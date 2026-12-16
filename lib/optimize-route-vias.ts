import type { Trace } from "./types"
import { optimizeRouteViasSteps } from "./via-optimization/optimize-route-vias-steps"
import type {
  Board,
  RouteViaOptimizationOptions,
} from "./via-optimization/types"

export { optimizeRouteViasSteps }
export type { RouteViaOptimizationOptions }

/** Reduce drilled vias on a complete, audited routing. Existing constrained
 * nets, split routes, fixed copper and terminal anchors stay in place. */
export function optimizeRouteVias<T extends Trace>(
  input: Board & { traces: readonly T[] },
  options: RouteViaOptimizationOptions<T>,
): T[] {
  const search = optimizeRouteViasSteps(input, options)
  let step = search.next()
  while (!step.done) step = search.next()
  return step.value
}
