import { length } from "../geometry"
import type { Trace } from "../types"
import { fixedCopper } from "../vector-scene"
import { JOIN_TOLERANCE_MM } from "./constants"
import { countPhysicalVias } from "./count-physical-vias"
import { getEligibleRoutes } from "./get-eligible-routes"
import { getSearchLimits } from "./get-search-limits"
import { rankReplacementSpans } from "./rank-replacement-spans"
import { replaceSpan } from "./replace-span"
import type { Board, RouteViaOptimizationOptions } from "./types"
import { validReplacement } from "./valid-replacement"

/** The pipeline advances this search cooperatively within its routing budget. */
export function* optimizeRouteViasSteps<T extends Trace>(
  input: Board & { traces: readonly T[] },
  options: RouteViaOptimizationOptions<T>,
): Generator<void, T[]> {
  const { traces: copper, ...board } = input
  const {
    maxViasPerSpan,
    maxCandidates,
    maxIterations,
    searchPadding,
    gridStep,
  } = getSearchLimits(options)
  if (!options.validate(copper))
    throw Error("Via optimization requires valid pre-routed copper")

  const traces = [...copper]
  if (!maxCandidates || !maxIterations) return traces
  const eligible = getEligibleRoutes(input, options.protectedConnectionNames)
  if (!eligible.length) return traces
  let candidatesLeft = maxCandidates
  const budget = { remaining: maxIterations }
  // VectorScene excludes the active net by ownership. Reuse all board
  // copper until an edit changes the obstacles for subsequent spans.
  let fixed = fixedCopper({ ...board, traces })
  const initialVias = countPhysicalVias(board, traces)
  let viaCount = initialVias
  // Allow one via pad diameter of extra planar copper per drill removed.
  // Account across the board so shortening one route can fund another detour.
  const lengthPerVia = input.minViaPadDiameter ?? 0.3
  let addedLength = 0
  const spanLimits = { maxViasPerSpan, minTraceWidth: input.minTraceWidth }
  // Each first attempt consumes at least one iteration and one candidate.
  let pending = eligible
    .slice(0, Math.min(maxIterations, maxCandidates))
    .map((route) => ({
      ...route,
      spans: rankReplacementSpans(traces[route.index].route, spanLimits),
      cursor: 0,
    }))
  // Share the global budget in rounds. A densely routed connection can have
  // hundreds of candidate spans and should not starve the other connections.
  while (candidatesLeft > 0 && budget.remaining > 0 && pending.length > 0) {
    for (const candidate of pending) {
      if (!candidatesLeft || !budget.remaining) break
      const { index, connection } = candidate
      const span = candidate.spans[candidate.cursor++]
      if (!span) continue
      candidatesLeft--
      budget.remaining--
      yield
      const trace = traces[index]
      const route = yield* replaceSpan({
        input: board,
        trace,
        connection,
        span,
        fixed,
        searchPadding,
        gridStep,
        budget,
      })
      if (!route || !validReplacement({ trace, route, span })) continue
      const proposal = traces.with(index, { ...trace, route })
      const proposedViaCount = countPhysicalVias(board, proposal)
      if (proposedViaCount >= viaCount) continue
      const proposedLength = addedLength + length(route) - length(trace.route)
      const allowance = (initialVias - proposedViaCount) * lengthPerVia
      if (proposedLength > allowance + JOIN_TOLERANCE_MM) continue
      addedLength = proposedLength
      traces[index] = proposal[index]
      fixed = fixedCopper({ ...board, traces })
      viaCount = proposedViaCount
      candidate.spans = rankReplacementSpans(traces[index].route, spanLimits)
      candidate.cursor = 0
    }
    pending = pending.filter(
      (candidate) => candidate.cursor < candidate.spans.length,
    )
  }
  if (viaCount < initialVias && !options.validate(traces)) return [...copper]
  return traces
}
