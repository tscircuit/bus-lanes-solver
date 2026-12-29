import { finishSurfaceTiming } from "./finish-surface-timing"
import type { FlexibleSignalState } from "./flexible-signal-state"
import { surfaceBusShortcutCandidates } from "./surface-bus-shortcuts"
import { useThroughViaSpan } from "./use-through-via-span"
import type { SimpleRouteJson, SolverOptions } from "./types"

/** Target the precision of the paired reference where tuning space permits.
 * A bus with several unrelated pairs has no unique timing reference. */
function preferredBusSkew(input: SimpleRouteJson): SimpleRouteJson {
  const buses = input.buses?.map((bus) => {
    if (bus.maxLengthSkew === undefined || bus.connectionNames.length <= 2)
      return bus
    const pairs = input.differentialPairs?.filter((pair) =>
      pair.connectionNames.every((name) => bus.connectionNames.includes(name)),
    )
    if (pairs?.length !== 1 || pairs[0].lengthTolerance >= bus.maxLengthSkew)
      return bus
    return { ...bus, maxLengthSkew: pairs[0].lengthTolerance }
  })
  return { ...input, buses }
}

/** After negotiation, every via has a real entry and exit layer. Recover
 * detours on the remaining buses before final length matching. */
export function* finishJointSurfaceRoutes(
  state: FlexibleSignalState,
  options: SolverOptions,
): Generator<void, FlexibleSignalState | null> {
  if (!state.native.layerDepths) {
    return yield* finishSurfaceTiming(state, options, { preserveTiming: true })
  }
  const direct = yield* surfaceBusShortcutCandidates(state, {
    pass: "pad_layer",
  })
  const outer = yield* surfaceBusShortcutCandidates(direct.at(-1)!, {
    pass: "outer_layers",
    maxExpansions: 60000,
  })
  const candidates = yield* surfaceBusShortcutCandidates(outer.at(-1)!, {
    pass: "untimed",
  })
  const best = candidates.at(-1)!
  const native = preferredBusSkew(state.native)
  const aligned = yield* useThroughViaSpan(best)
  let finished = yield* finishSurfaceTiming({ ...aligned, native }, options, {
    preserveTiming: true,
  })
  if (!finished && aligned !== best) {
    finished = yield* finishSurfaceTiming({ ...best, native }, options, {
      preserveTiming: true,
    })
  }
  if (!finished) {
    return yield* finishSurfaceTiming(state, options, { preserveTiming: true })
  }
  return {
    ...finished,
    native: state.native,
    pending: { ...finished.pending, buses: state.native.buses },
  }
}
