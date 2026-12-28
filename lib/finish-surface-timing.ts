import { BusLanesSolver } from "./bus-lanes-solver"
import { chamferOrdinaryCorners } from "./chamfer-ordinary-corners"
import { extendPackageCoupling } from "./extend-package-coupling"
import { exteriorPairSpacingReports } from "./exterior-pair-spacing"
import { pairCouplingReports } from "./pair-coupling"
import type { FlexibleSignalState } from "./flexible-signal-state"
import { joinSignalEscapes } from "./join-signal-escapes"
import { tuningPathIsSelfClear } from "./length-tuning"
import { normalizeSurfaceCarriers } from "./normalize-surface-carriers"
import { rebalancePairEscapes } from "./rebalance-pair-escapes"
import { reduceOrdinaryTurns } from "./reduce-ordinary-turns"
import { routeAnglesAreConventional } from "./route-angle-validation"
import { busLengthReports, pairLengthReports } from "./route-lengths"
import { runBoundedRouting } from "./run-bounded-routing"
import { shortenPairApproaches } from "./shorten-pair-approaches"
import { rebuildBlockedTuningBanks } from "./smooth-length-tuning"
import { tuneGeneratedOrdinaryEscapes } from "./tune-generated-ordinary-escapes"
import { tuneGeneratedPairEscapes } from "./tune-generated-pair-escapes"
import type { SimpleRouteJson, SolverOptions, Trace, Wire } from "./types"
import { fixedCopper, routeCopper, VectorScene } from "./vector-scene"

/** A skew limit is the maximum acceptable mismatch. On a freshly planned
 * pair, try equal lengths first to leave margin for manufacturing variation.
 * Keep the original tolerance for acceptance when tuning space is limited. */
export function* finishPairTiming({
  state,
  options,
  preserveTiming = false,
}: {
  state: FlexibleSignalState
  options: SolverOptions
  preserveTiming?: boolean
}): Generator<void, FlexibleSignalState | null> {
  const { native } = state
  const pairs = native.differentialPairs
  if (pairs?.some((pair) => pair.lengthTolerance > 0)) {
    const target = pairs.map((pair) => ({ ...pair, lengthTolerance: 0 }))
    const balanced = yield* finishSurfaceTiming(
      { ...state, native: { ...native, differentialPairs: target } },
      options,
      { preserveTiming },
    )
    if (balanced) {
      return {
        ...balanced,
        native,
        pending: { ...balanced.pending, differentialPairs: pairs },
      }
    }
  }
  return yield* finishSurfaceTiming(state, options, { preserveTiming })
}

/** Reserve matched bus and paired copper before unrelated surface controls use
 * its tuning corridors. Later cleanup preserves valid timing paths and curves
 * while finishing newly inserted controls against that hard copper. */
export function* finishSurfaceTiming(
  previous: FlexibleSignalState,
  options: SolverOptions,
  policy: { preserveTiming?: boolean; maxSteps?: number } = {},
): Generator<void, FlexibleSignalState | null> {
  const { native } = previous
  const paired = new Set(
    native.differentialPairs?.flatMap((pair) => pair.connectionNames),
  )
  const coupledPairs = native.differentialPairs?.filter(
    (pair) =>
      pair.traceGap !== undefined || pair.maxUncoupledLength !== undefined,
  )
  const coupled = new Set(coupledPairs?.flatMap((pair) => pair.connectionNames))
  const timing = new Set([
    ...(native.buses?.flatMap((bus) => bus.connectionNames) ?? []),
    ...paired,
  ])
  const carriers = structuredClone([...previous.retained, ...previous.traces])
  const byName = new Map(
    carriers.map((trace) => [trace.connection_name, trace]),
  )
  let prepared: { input: SimpleRouteJson; traces: Trace[]; escapes: Trace[] } =
    normalizeSurfaceCarriers(
      {
        ...native,
        connections: native.connections.map((connection) => {
          const trace = byName.get(connection.name)!
          return {
            ...connection,
            pointsToConnect: [trace.route[0], trace.route.at(-1)!] as Wire[],
          }
        }),
        traces: [...(native.traces ?? []), ...previous.escapes],
      },
      carriers,
      previous.escapes,
    )
  const maxSteps = policy.maxSteps ?? 200000
  const geometryIsValid = (trace: Trace) => {
    const joined = joinSignalEscapes(
      trace,
      prepared.escapes.filter(
        (escape) => escape.connection_name === trace.connection_name,
      ),
    )
    if (!routeAnglesAreConventional([joined])) return false
    const clearance =
      native.minTraceToPadEdgeClearance ?? native.defaultObstacleMargin ?? 0.075
    const runs: Wire[][] = []
    for (const point of joined.route) {
      if (point.route_type !== "wire") {
        runs.push([])
        continue
      }
      let run = runs.at(-1)
      if (!run || (run.length && run[0].layer !== point.layer))
        runs.push((run = []))
      run.push(point)
    }
    return runs.every(
      (run) =>
        run.length < 2 || tuningPathIsSelfClear(run, run[0].width + clearance),
    )
  }
  try {
    const fixed = fixedCopper(prepared.input)
    for (let pass = 0; pass < 3; pass++) {
      const before = prepared.traces
      const protectedNames = new Set(
        before
          .filter(
            (trace) =>
              (policy.preserveTiming || coupled.has(trace.connection_name!)) &&
              timing.has(trace.connection_name!) &&
              geometryIsValid(trace),
          )
          .map((trace) => trace.connection_name!),
      )
      prepared.traces = [...before]
      for (let index = 0; index < prepared.traces.length; index++) {
        const trace = prepared.traces[index]
        if (
          coupled.has(trace.connection_name!) ||
          trace.coupledSection ||
          protectedNames.has(trace.connection_name!)
        )
          continue
        const first = trace.route[0] as Wire
        const connection = prepared.input.connections.find(
          (candidate) => candidate.name === trace.connection_name,
        )!
        prepared.traces[index] = {
          ...trace,
          curvedSegments: undefined,
          route: reduceOrdinaryTurns(
            trace.route,
            new VectorScene(prepared.input, connection, first.width, [
              ...fixed,
              ...prepared.traces.flatMap(routeCopper),
            ]),
          ).map((point) => ({
            ...point,
            route_type: "wire",
            layer: first.layer,
            width: first.width,
          })),
        }
      }
      // Excluding protected connections makes chamfering keep their complete
      // carrier objects and metadata while their copper remains hard.
      const cleanupInput = {
        ...prepared.input,
        connections: prepared.input.connections.filter(
          (connection) => !protectedNames.has(connection.name),
        ),
      }
      prepared.traces = chamferOrdinaryCorners(
        cleanupInput,
        prepared.traces,
        fixed,
      ).map((trace, index) =>
        protectedNames.has(trace.connection_name!) ||
        (!geometryIsValid(trace) && geometryIsValid(before[index]))
          ? before[index]
          : trace,
      )
      yield
    }
    const accepted = () =>
      [
        ...busLengthReports(prepared.input, prepared.traces),
        ...pairLengthReports(prepared.input, prepared.traces),
      ].every(
        (report) =>
          (report.toleranceMm === null || report.matched) &&
          report.withinLengthLimit &&
          report.aboveMinimumLength,
      ) &&
      exteriorPairSpacingReports(
        { ...prepared.input, differentialPairs: coupledPairs },
        prepared.traces,
      ).every((report) => report.matched) &&
      pairCouplingReports(prepared.input, prepared.traces).every(
        (report) => report.matched,
      )
    if (policy.preserveTiming && !accepted()) {
      const tuned = yield* runBoundedRouting(
        tuneGeneratedOrdinaryEscapes(
          prepared.input,
          prepared.traces,
          prepared.escapes,
          { maxCandidatesPerEscape: 4096 },
        ),
        maxSteps,
      )
      if (tuned) prepared = tuned
    }
    let validated = false
    if (
      native.layerDepths &&
      previous.escapes.length &&
      options.smoothTuning &&
      !paired.size &&
      prepared.traces.some((trace) => trace.curvedSegments?.length) &&
      !accepted()
    ) {
      // Retargeting an escape changes the length of its via. Give a blocked
      // lane its original tuning space back before moving other copper.
      const rebuilt = rebuildBlockedTuningBanks(prepared.input, prepared.traces)
      if (rebuilt?.every(geometryIsValid)) {
        validated = yield* validateSurfaceTiming({
          input: prepared.input,
          traces: rebuilt,
          options,
          maxSteps,
        })
        if (validated) prepared.traces = rebuilt
      }
    }
    if (!accepted()) {
      const matched = yield* solveRefinement(
        prepared.input,
        prepared.traces,
        options,
        maxSteps,
      )
      if (!matched) return null
      prepared.traces = matched
      const extended = yield* runBoundedRouting(
        extendPackageCoupling(prepared.input, prepared.traces),
        maxSteps,
      )
      if (!extended) return null
      prepared.traces = extended
      if (
        exteriorPairSpacingReports(prepared.input, prepared.traces).some(
          (report) => !report.matched,
        )
      ) {
        const repaired = yield* runBoundedRouting(
          extendPackageCoupling(
            prepared.input,
            shortenPairApproaches(prepared.input, prepared.traces),
            { preserveMatching: false },
          ),
          maxSteps,
        )
        if (!repaired) return null
        prepared.traces = repaired
      }
      if (!accepted()) {
        const tuned = yield* runBoundedRouting(
          tuneGeneratedPairEscapes(
            prepared.input,
            prepared.traces,
            prepared.escapes,
            options,
          ),
          maxSteps,
        )
        if (tuned) prepared = tuned
        if (!accepted()) {
          const balanced = yield* runBoundedRouting(
            rebalancePairEscapes(
              prepared.input,
              prepared.traces,
              prepared.escapes,
              options,
            ),
            maxSteps,
          )
          if (balanced) prepared = balanced
        }
        if (!accepted()) {
          const rematched = yield* solveRefinement(
            prepared.input,
            prepared.traces,
            options,
            maxSteps,
          )
          if (!rematched) return null
          prepared.traces = rematched
        }
      }
    }
    if (!accepted()) return null
    if (
      !validated &&
      !(yield* validateSurfaceTiming({
        input: prepared.input,
        traces: prepared.traces,
        options,
        maxSteps,
      }))
    )
      return null
    return {
      native,
      pending: prepared.input,
      escapes: prepared.escapes,
      retained: prepared.traces.filter((trace) =>
        paired.has(trace.connection_name!),
      ),
      traces: prepared.traces.filter(
        (trace) => !paired.has(trace.connection_name!),
      ),
    }
  } catch {
    return null
  }
}

export function* validateSurfaceTiming({
  input,
  traces,
  options,
  maxSteps = 200000,
}: {
  input: SimpleRouteJson
  traces: Trace[]
  options: SolverOptions
  maxSteps?: number
}): Generator<void, boolean> {
  const validator = BusLanesSolver.forValidation(input, traces, options)
  const result = yield* runSurfaceSolver(validator, maxSteps)
  return result !== null
}

function* solveRefinement(
  input: SimpleRouteJson,
  traces: Trace[],
  options: SolverOptions,
  maxSteps: number,
): Generator<void, Trace[] | null> {
  const solver = BusLanesSolver.forRefinement(input, traces, options)
  return yield* runSurfaceSolver(solver, maxSteps)
}

function* runSurfaceSolver(
  solver: BusLanesSolver,
  maxSteps: number,
): Generator<void, Trace[] | null> {
  try {
    let steps = 0
    while (!solver.solved && !solver.failed && steps++ < maxSteps) {
      solver.step()
      yield
    }
    return solver.solved ? solver.traces : null
  } finally {
    if (!solver.solved && !solver.failed) solver.tryFinalAcceptance()
  }
}
