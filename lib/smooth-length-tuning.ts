import { createTerminalViaClearanceChecker } from "./terminal-via-clearance"
import { chamferOrdinaryCorners } from "./chamfer-ordinary-corners"
import { reduceOrdinaryTurns } from "./reduce-ordinary-turns"
import { routeAnglesAreConventional } from "./route-angle-validation"
import { foldedTuningLobes } from "./folded-tuning"
import { packageApproachRegions, pointInBox } from "./package-approach-regions"
import { tuningPathIsSelfClear } from "./length-tuning"
import { smoothTuningLobes, roundedTuningLobes } from "./smooth-tuning"
import {
  fixedRouteLength,
  minimumBalancedLengthTargets,
  minimumLengthTargets,
  assertLengthTargets,
} from "./route-lengths"
import { distance, length, simplify, segmentDistance } from "./geometry"
import { createPendingViaSiteGuard } from "./pending-via-sites"
import { VectorScene, fixedCopper, routeCopper } from "./vector-scene"
import type {
  SimpleRouteJson,
  Trace,
  Point,
  Wire,
  ConnectionName,
} from "./types"

/** A feasible partial tuning state is diagnostic input for a joint reroute,
 * never an accepted solution. */
export class IncompleteLengthTuningError extends Error {
  constructor(
    readonly traces: Trace[],
    readonly unfinished: string[],
  ) {
    super(`Insufficient tuning clearance for ${unfinished.join(", ")}`)
  }
}

/** Retry only when an alternative set of targets meets the same constraints. */
export function matchSmoothLengths({
  input,
  traces,
  targets,
  packageOnlyPairTuning,
}: {
  input: SimpleRouteJson
  traces: Trace[]
  targets: Map<ConnectionName, number>
  packageOnlyPairTuning: boolean
}): Trace[] {
  const options = { packageOnlyPairTuning, keepPendingViaSites: true }
  try {
    return tuneSmoothLengths(input, traces, targets, options)
  } catch (error) {
    if (!(error instanceof IncompleteLengthTuningError)) throw error
    if (input.buses?.some((bus) => bus.skewReference === "mean")) {
      const balanced = minimumBalancedLengthTargets({ input, traces })
      assertLengthTargets(input, balanced)
      return tuneSmoothLengths(input, traces, balanced, options)
    }
    // The host's via estimate can need more space than the board has.
    // Keep every measured depth, declared length bound and skew window.
    if (!input.estimatedViaLength || input.layerDepths) throw error
    const required = minimumLengthTargets(
      { ...input, estimatedViaLength: undefined },
      traces,
    )
    const canReduce = [...required].some(
      ([name, length]) => length < targets.get(name)! - 1e-9,
    )
    if (!canReduce) throw error
    assertLengthTargets(input, required)
    return tuneSmoothLengths(input, traces, required, options)
  }
}

/** Reuse the space occupied by a bank that no longer fits its length target
 * after generated approaches have moved to their final copper layers. */
export function rebuildBlockedTuningBanks(
  input: SimpleRouteJson,
  traces: Trace[],
): Trace[] | null {
  const tune = (carriers: Trace[]) => {
    const targets = minimumLengthTargets(input, carriers)
    assertLengthTargets(input, targets)
    return tuneSmoothLengths(input, carriers, targets, {
      keepPendingViaSites: true,
    })
  }
  let blocked: string[]
  try {
    return tune(traces)
  } catch (error) {
    if (!(error instanceof IncompleteLengthTuningError)) return null
    blocked = error.unfinished
  }
  const fixed = fixedCopper(input)
  const reopened = [...traces]
  for (const name of blocked) {
    const index = reopened.findIndex((trace) => trace.connection_name === name)
    const carrier = reopened[index]
    if (!carrier?.curvedSegments?.length) continue
    const connection = input.connections.find(
      (candidate) => candidate.name === name,
    )!
    const { layer, width } = carrier.route[0] as Wire
    const occupied = [
      ...fixed,
      ...reopened.filter((trace) => trace !== carrier).flatMap(routeCopper),
    ]
    const route = reduceOrdinaryTurns(
      carrier.route,
      new VectorScene(input, connection, width, occupied),
    )
    reopened[index] = chamferOrdinaryCorners(
      input,
      [
        {
          ...carrier,
          curvedSegments: undefined,
          route: route.map((point) => ({
            ...point,
            route_type: "wire",
            layer,
            width,
          })),
        },
      ],
      occupied,
    )[0]
  }
  if (reopened.every((trace, index) => trace === traces[index])) return null
  try {
    return tune(reopened)
  } catch {
    return null
  }
}

/** Generate continuous octilinear tuning patterns while preserving every other
 * lane as hard copper. Revisit blocked lanes after neighboring tuning frees space. */
export function tuneSmoothLengths(
  input: SimpleRouteJson,
  traces: Trace[],
  targets: Map<string, number>,
  options: {
    priorityConnectionNames?: string[]
    maxCandidates?: number
    packMeanders?: boolean
    packageOnlyPairTuning?: boolean
    protectPairedTerminalVias?: boolean
    /** Rank hard-clear banks during negotiated routing. Soft conflicts must
     * still be resolved before accepting the complete circuit. */
    candidateScore?: (trace: Trace) => number
    alignPeriods?: boolean
    /** Completed-bus matching: a bank must leave every pad of a net routed by
     * a later request at least one via site it still had. */
    keepPendingViaSites?: boolean
    /** With keepPendingViaSites: a site Core reserved for the pad's net counts
     * as one, not only the solver's own sites beside the pad. */
    countReservedViaSites?: boolean
    /** Every pair declares an uncoupled budget, so the lanes may be rebuilt
     * with minimum-clearance bends like an unpaired bus. */
    pairsAllowUncoupledLength?: boolean
  } = {},
) {
  let attempted = 0
  let allowFolded = false
  let triedWideReturn = false
  let allowClearanceBends = false
  const hasCoupledPairs = input.differentialPairs?.some(
    (pair) =>
      pair.traceGap !== undefined || pair.maxUncoupledLength !== undefined,
  )
  const tuningCoupledSections = traces.some((trace) => trace.coupledSection)
  const hasCoupledSections =
    tuningCoupledSections || input.traces?.some((trace) => trace.coupledSection)
  // Keep the common pitch when tuning a pair or aligning adjacent lanes.
  // Fixed pairs in the input do not constrain the pitch of a separate escape.
  const independentBank = !options.alignPeriods && !tuningCoupledSections
  const canChangeBendRadius =
    options.pairsAllowUncoupledLength ||
    (!hasCoupledPairs && !hasCoupledSections)
  let preferWideReturns =
    canChangeBendRadius && !options.alignPeriods && !options.candidateScore
  const fixed = fixedCopper(input)
  function* candidates(
    t: Trace,
    scene: VectorScene,
    keepsPendingViaSites: ReturnType<typeof createPendingViaSiteGuard>,
    fractionOfDeficit = 1,
  ): Generator<Trace> {
    const connection = input.connections.find(
      (c) => c.name === t.connection_name,
    )!
    // Keep the existing coupled-pair correction path unchanged. Independent
    // lane tuning must not spend additional copper length in its via land.
    const terminalViaCopperIsClear =
      t.coupledSection && !options.protectPairedTerminalVias
        ? (_path: Point[]) => true
        : createTerminalViaClearanceChecker(input, t, {
            preserveExistingApproach: !options.protectPairedTerminalVias,
          })
    const width = (t.route[0] as Wire).width
    const fixedLength = fixedRouteLength(input, connection.name)
    const currentLength = length(t.route) + fixedLength
    const delta =
      (targets.get(connection.name)! - currentLength) * fractionOfDeficit
    if (delta < 1e-8) {
      yield t
      return
    }
    const clearance =
      input.minTraceToPadEdgeClearance ?? input.defaultObstacleMargin ?? 0.075
    const pair = input.differentialPairs?.find((p) =>
      p.connectionNames.includes(t.connection_name!),
    )
    const regions =
      pair && options.packageOnlyPairTuning
        ? packageApproachRegions(
            input,
            width + (pair.traceGap ?? clearance) / 2 + clearance,
          )
        : []
    const returnSpacing = width + clearance
    // Opposing return arms need one trace width plus the requested clearance.
    // Keep the established bend size first; a blocked ordinary bank can retry
    // at this physical minimum without relaxing its copper validators.
    const minRadius = allowClearanceBends
      ? returnSpacing / 2
      : Math.max(width * 1.2, clearance)
    const pitch = 4 * minRadius
    // When displacing neighbors, candidateScore ranks the first clear banks
    // by conflicts. Reordering equal runs changes that bounded candidate set.
    const preferInterior = !options.candidateScore && !!t.curvedSegments?.length
    const segments = t.route
      .slice(1)
      .map((p, i) => {
        const a = t.route[i],
          span = distance(a, p)
        const midpoint = { x: (a.x + p.x) / 2, y: (a.y + p.y) / 2 }
        const normal =
          span > 1e-8
            ? { x: -(p.y - a.y) / span, y: (p.x - a.x) / span }
            : { x: 0, y: 0 }
        const height = 2 * minRadius
        const openSides = [-1, 1].filter((side) =>
          scene.visible(midpoint, {
            x: midpoint.x + side * normal.x * height,
            y: midpoint.y + side * normal.y * height,
          }),
        ).length
        // Repeated return arms are equal up to roundoff. When adding length
        // to an existing bank, keep the extra folds away from terminal exits.
        let inset = 0
        if (preferInterior)
          inset = Math.min(
            distance(midpoint, t.route[0]),
            distance(midpoint, t.route[t.route.length - 1]),
          )
        return { i, span, openSides, inset }
      })
      .sort((a, b) => {
        if (a.openSides !== b.openSides) return b.openSides - a.openSides
        if (Math.abs(b.span - a.span) > 1e-8 || !preferInterior)
          return b.span - a.span
        if (Math.abs(b.inset - a.inset) < 1e-8) return 0
        return b.inset - a.inset
      })
    // Keep the established wide-bank search first. Package approaches can have
    // a small free pocket at an endpoint, so retry with compact, endpoint-aligned
    // banks only after every ordinary run has exhausted the original choices.
    const folded = allowFolded
    // Each lane (and each partial-deficit retry) must get a chance to search.
    // A shared counter let one difficult lane starve every later connection.
    let attemptedFolded = 0
    for (const compact of folded ? [false] : [false, true])
      for (const { i } of segments) {
        // A second bank must use an ordinary run; never place new teeth inside
        // the sampled arcs of a previously accepted smooth correction.
        if (t.curvedSegments?.includes(i + 1)) continue
        if (
          t.coupledSection &&
          i >= t.coupledSection[0] &&
          i < t.coupledSection[1]
        )
          continue
        const a = t.route[i],
          b = t.route[i + 1],
          span = distance(a, b)
        if (span < 0.01) continue
        const ux = (b.x - a.x) / span,
          uy = (b.y - a.y) / span
        // Spread substantial deficits over several lobes without turning small
        // corrections into dozens of microscopic teeth.
        const maximumTeeth = Math.floor((span * 0.9) / pitch)
        let preferredTeeth = Math.min(
          maximumTeeth,
          Math.max(2, Math.ceil(delta / (12 * width))),
        )
        if (options.packMeanders) {
          preferredTeeth = maximumTeeth
          // An isolated correction below one bend diameter needs only one lobe.
          if (independentBank && delta <= 2 * minRadius) preferredTeeth = 1
        }
        const counts = Array.from(
          { length: maximumTeeth },
          (_, i) => i + 1,
        ).sort(
          (a, b) =>
            Math.abs(a - preferredTeeth) - Math.abs(b - preferredTeeth) ||
            b - a,
        )
        function* placements(): Generator<{
          teeth: number
          fraction: number
          position: number
          radius?: number
        }> {
          if (folded) {
            for (const teeth of [1, 2, 3])
              for (const fraction of [0.9, 0.65, 0.4])
                for (const position of [0.5, 0, 1])
                  yield { teeth, fraction, position }
            return
          }
          // A two-width radius leaves three widths between the return arms.
          // A square lobe adds 2πr. Without packing, leave one diameter
          // of extra straight run on each leg to reduce the number of turns.
          if (!compact && !pair && !t.coupledSection && preferWideReturns) {
            const radius = Math.max(minRadius, 2 * width)
            let lengthPerLobe = 2 * Math.PI * radius
            if (!options.packMeanders) lengthPerLobe += 4 * radius
            const teeth = Math.min(
              Math.floor((0.9 * span) / (4 * radius)),
              Math.ceil(delta / lengthPerLobe),
            )
            if (teeth > 1) {
              triedWideReturn = true
              yield { teeth, fraction: 0.9, position: 0.5, radius }
            }
          }
          if (options.alignPeriods) {
            const projection = a.x * ux + a.y * uy
            for (const period of [0.5, 0.6, 0.8, 1, 1.2, 1.6, 2])
              for (const phaseFraction of [0, 0.25, 0.5, 0.75]) {
                if (period < pitch) continue
                const phase = period * phaseFraction
                const offset =
                  Math.ceil((projection - phase + 1e-9) / period) * period +
                  phase -
                  projection
                const teeth = Math.floor((span - offset - 0.01) / period)
                if (teeth < 1) continue
                const fraction = (teeth * period) / span
                const position = offset / (span * (1 - fraction))
                if (position >= 0 && position <= 1)
                  yield { teeth, fraction, position }
              }
          }
          for (const teeth of counts) {
            if (!compact) {
              for (const fraction of [0.9, 0.65, 0.4])
                for (const phase of [0.5, 0, 1])
                  yield {
                    teeth,
                    fraction,
                    position: 0.05 + 0.9 * phase,
                  }
            } else {
              for (const fraction of [0.9, 0.65, 0.4])
                for (const position of [0, 1])
                  yield { teeth, fraction, position }
              for (const fraction of [0.25, 0.15, 0.1])
                for (const position of [0.5, 0.05, 0.95, 0, 1])
                  yield { teeth, fraction, position }
            }
          }
        }
        for (const {
          teeth,
          fraction,
          position,
          radius = minRadius,
        } of placements()) {
          const w = (span * fraction) / teeth
          if (!folded && w < pitch) continue
          for (const side of [1, -1])
            for (const createLobes of folded
              ? [foldedTuningLobes]
              : [roundedTuningLobes, smoothTuningLobes]) {
              const offset = span * (1 - fraction) * position
              const start = { x: a.x + ux * offset, y: a.y + uy * offset }
              const end = {
                x: start.x + ux * span * fraction,
                y: start.y + uy * span * fraction,
              }
              if (folded) {
                if (
                  ++attemptedFolded >
                  Math.min(1024, options.maxCandidates ?? 1024)
                )
                  return
              }
              if (
                !folded &&
                ++attempted > (options.maxCandidates ?? Infinity)
              ) {
                if (triedWideReturn || options.packMeanders) return
                throw Error("Smooth tuning candidate budget exhausted")
              }
              const lobes = createLobes(start, end, delta, teeth, side, radius)
              if (
                !lobes ||
                (regions.length &&
                  !regions.some((r) =>
                    lobes.every((p) => pointInBox(p, r.copper)),
                  ))
              )
                continue
              const bump: Point[] = [a, ...lobes, b]
              if (!scene.pathVisible(bump)) continue
              const next = (
                t.coupledSection ? (points: Point[]) => points : simplify
              )([...t.route.slice(0, i), ...bump, ...t.route.slice(i + 2)])
              if (
                Math.abs(length(next) + fixedLength - (currentLength + delta)) >
                1e-6
              )
                continue
              if (
                !terminalViaCopperIsClear(next) ||
                !tuningPathIsSelfClear(next, returnSpacing) ||
                !keepsPendingViaSites(
                  bump,
                  connection.pointsToConnect[0].layer,
                  width,
                )
              )
                continue
              const candidate: Trace = {
                ...t,
                coupledSection: t.coupledSection
                  ? (t.coupledSection.map((v) =>
                      v > i ? v + next.length - t.route.length : v,
                    ) as [number, number])
                  : undefined,
                curvedSegments: next.slice(1).flatMap((p, i) => {
                  const dx = Math.abs(p.x - next[i].x),
                    dy = Math.abs(p.y - next[i].y)
                  return Math.min(dx, dy) > 1e-8 && Math.abs(dx - dy) > 1e-8
                    ? [i + 1]
                    : []
                }),
                route: next.map((p) => ({
                  ...p,
                  route_type: "wire",
                  layer: connection.pointsToConnect[0].layer,
                  width,
                })),
              }
              if (routeAnglesAreConventional([candidate])) yield candidate
            }
        }
      }
  }
  const result = [...traces]
  const deficits = traces.map(
    (trace) =>
      targets.get(trace.connection_name!)! -
      length(trace.route) -
      fixedRouteLength(input, trace.connection_name!),
  )
  // Reserve tuning space for the largest corrections before small corrections
  // occupy the neighboring pockets. Keep output and connection order intact.
  const pending = new Set(
    traces
      .map((_, i) => i)
      .sort((a, b) => {
        const order = options.priorityConnectionNames ?? []
        const rank = (index: number) => {
          const n = order.indexOf(traces[index].connection_name!)
          return n < 0 ? Infinity : n
        }
        return rank(a) - rank(b) || deficits[b] - deficits[a]
      }),
  )
  const partialBanks = new Map<number, number>()
  const tuningOrder = [...pending]
  let allowPartial = false
  while (pending.size) {
    let changed = false
    for (const index of pending) {
      const connection = input.connections.find(
        (c) => c.name === traces[index].connection_name,
      )!
      const scene = new VectorScene(
        input,
        connection,
        (result[index].route[0] as Wire).width,
        [...fixed, ...result.flatMap(routeCopper)],
      )
      const keepsPendingViaSites = options.keepPendingViaSites
        ? createPendingViaSiteGuard({
            input,
            traces: result,
            countReservedSites: options.countReservedViaSites ?? false,
          })
        : () => true
      let next: Trace | undefined
      if (!options.candidateScore)
        next = candidates(result[index], scene, keepsPendingViaSites).next()
          .value
      else {
        let best = Infinity,
          evaluated = 0
        for (const candidate of candidates(
          result[index],
          scene,
          keepsPendingViaSites,
        )) {
          const score = options.candidateScore(candidate)
          if (score < best) {
            best = score
            next = candidate
          }
          if (!score || ++evaluated >= 128) break
        }
      }
      // A narrow approach may have enough aggregate space in several runs,
      // even though no individual run can fit the whole deficit. Preserve the
      // original single-bank choice when possible; only split after every
      // pending lane has exhausted those candidates.
      if (!next && allowPartial && (partialBanks.get(index) ?? 0) < 8) {
        for (const fraction of [0.5, 0.25]) {
          next = candidates(
            result[index],
            scene,
            keepsPendingViaSites,
            fraction,
          ).next().value
          if (next) {
            partialBanks.set(index, (partialBanks.get(index) ?? 0) + 1)
            break
          }
        }
      }
      if (!next) continue
      result[index] = next
      if (
        length(next.route) + fixedRouteLength(input, connection.name) >=
        targets.get(connection.name)! - 1e-8
      )
        pending.delete(index)
      changed = true
    }
    if (changed) continue
    // A wide bank may take the only space available to the next lane. Retry
    // the original carriers and budget before splitting any correction.
    preferWideReturns = false
    if (triedWideReturn) {
      triedWideReturn = false
    } else if (!allowPartial) {
      allowPartial = true
      continue
    } else if (!allowFolded) {
      // Preserve all ordinary and partial-bank solutions before trying folded
      // pockets. Their separate bounded budget cannot starve package tuning.
      allowFolded = true
      allowPartial = false
      // A partial ordinary bank can occupy the pocket the folded replacement
      // needs. Reset only unfinished lanes: discarding completed corrections
      // can make a previously solved small deficit impossible to fold.
      for (const index of pending) result[index] = traces[index]
      partialBanks.clear()
      continue
    } else if (!allowClearanceBends && canChangeBendRadius) {
      // Last resort for crowded banks, still using the requested clearance.
      allowClearanceBends = true
    } else break
    allowFolded = allowPartial = false
    attempted = 0
    partialBanks.clear()
    pending.clear()
    for (const index of tuningOrder) {
      result[index] = traces[index]
      pending.add(index)
    }
  }
  if (pending.size)
    throw new IncompleteLengthTuningError(
      result,
      [...pending].map((i) => traces[i].connection_name!),
    )
  return result
}
