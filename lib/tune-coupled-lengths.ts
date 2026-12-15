import { tuneSmoothLengths } from "./smooth-length-tuning"
import { minimumLengthTargets } from "./route-lengths"
import { fixedCopper, routeCopper } from "./vector-scene"
import type { SimpleRouteJson, Trace } from "./types"
import {
  tunePairInSharedCorridor,
  type PairedTuningBudget,
} from "./tune-pair-in-shared-corridor"
import { totalTraceLength } from "./total-trace-length"

/** Tune shared corridors jointly; residual skew corrections are restricted to
 * package approaches. All coordinates and planar copper lengths are board mm. */
export function tuneCoupledLengths(
  { input, traces }: { input: SimpleRouteJson; traces: Trace[] },
  options: {
    maxCandidates?: number
    packMeanders?: boolean
    packageOnlyPairTuning?: boolean
    protectPairedTerminalVias?: boolean
    priorityConnectionNames?: string[]
  } = {},
): Trace[] {
  // First fix pair skew without allowing the individual tuner into the corridor.
  const pairedInput = { ...input, buses: [] }
  let result = tuneSmoothLengths(
    input,
    traces,
    minimumLengthTargets(pairedInput, traces),
    options,
  )
  const budget: PairedTuningBudget = {
    attempted: 0,
    maxCandidates: options.maxCandidates ?? Infinity,
  }
  const fixed = fixedCopper(input)
  for (const pair of input.differentialPairs ?? []) {
    const indices = pair.connectionNames.map((n) =>
      result.findIndex((t) => t.connection_name === n),
    )
    const rails = indices.map((i) => result[i])
    if (rails.some((t) => !t.coupledSection)) continue
    const targets = minimumLengthTargets(input, result)
    const deficit = Math.max(
      ...rails.map(
        (t) => targets.get(t.connection_name!)! - totalTraceLength(input, t),
      ),
    )
    if (deficit < 1e-8) continue
    const accepted = tunePairInSharedCorridor({
      input,
      pair,
      rails,
      targets,
      otherCopper: [
        ...fixed,
        ...result.filter((_, n) => !indices.includes(n)).flatMap(routeCopper),
      ],
      packMeanders: options.packMeanders,
      budget,
    })
    if (!accepted)
      throw Error(
        `No shared tuning corridor for ${pair.connectionNames.join(", ")}`,
      )
    indices.forEach((index, k) => {
      result[index] = accepted[k]
    })
  }
  // Shared additions can raise overlapping bus targets; propagate before tuning singles.
  // The minimum-clearance rebuild is otherwise kept for buses without pairs;
  // a pair with an uncoupled budget allows it, and the final pair check still
  // holds each pair to that budget.
  const pairsAllowUncoupledLength =
    !!input.differentialPairs?.length &&
    input.differentialPairs.every(
      (pair) => pair.maxUncoupledLength !== undefined,
    )
  return tuneSmoothLengths(input, result, minimumLengthTargets(input, result), {
    ...options,
    pairsAllowUncoupledLength,
  })
}
