import { pairedArcNeedsTangents } from "./paired-arc-sampling"
import {
  applyToPoint,
  compose,
  inverse,
  rotate,
  translate,
  type Matrix,
} from "transformation-matrix"
import {
  createPairedTuningLobes,
  pairedTuningPatterns,
  type PairedTuningShape,
} from "./paired-tuning-patterns"
import { tuneSmoothLengths } from "./smooth-length-tuning"
import { fixedRouteLength, minimumLengthTargets } from "./route-lengths"
import { distance, length } from "./geometry"
import { VectorScene, fixedCopper, routeCopper } from "./vector-scene"
import { tuningPathIsSelfClear } from "./length-tuning"
import type {
  ConnectionName,
  SimpleRouteJson,
  Trace,
  Point,
  Wire,
} from "./types"

interface SharedTuningCorridor {
  localToBoardTransform: Matrix
  boardToLocalTransform: Matrix
  offset: number
}

function totalTraceLength(input: SimpleRouteJson, trace: Trace): number {
  return length(trace.route) + fixedRouteLength(input, trace.connection_name!)
}

function projectAlongCorridor(
  { point }: { point: Point },
  corridor: SharedTuningCorridor,
): number {
  return applyToPoint(corridor.boardToLocalTransform, point).x
}

function corridorCenterPoint(
  { distanceAlongCorridor }: { distanceAlongCorridor: number },
  corridor: SharedTuningCorridor,
): Point {
  return applyToPoint(corridor.localToBoardTransform, {
    x: distanceAlongCorridor,
    y: corridor.offset / 2,
  })
}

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
  const result = tuneSmoothLengths(
    input,
    traces,
    minimumLengthTargets(pairedInput, traces),
    options,
  )
  tuneSharedCorridors({ input, result, options })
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

/** With unfinished lanes outside the working set, their lengths still
 * determine how much copper the two rails must gain together. */
export function tuneSharedCorridors({
  input,
  result,
  options,
  busTargets,
}: {
  input: SimpleRouteJson
  result: Trace[]
  options: {
    packMeanders?: boolean
    maxCandidates?: number
    /** Prefer several low lobes over one tall loop. */
    compactLobes?: boolean
  }
  busTargets?: ReadonlyMap<ConnectionName, number>
}): void {
  let attempted = 0
  const fixed = fixedCopper(input)
  for (const pair of input.differentialPairs ?? []) {
    const indices = pair.connectionNames.map((n) =>
      result.findIndex((t) => t.connection_name === n),
    )
    const rails = indices.map((i) => result[i])
    if (rails.some((t) => !t?.coupledSection)) continue
    const targets = busTargets ?? minimumLengthTargets(input, result)
    const deficit = Math.max(
      ...rails.map(
        (t) => targets.get(t.connection_name!)! - totalTraceLength(input, t),
      ),
    )
    if (deficit < 1e-8) continue
    const width = (rails[0].route[0] as Wire).width
    const gap =
      pair.traceGap ??
      input.minTraceToPadEdgeClearance ??
      input.defaultObstacleMargin ??
      0.075
    const spacing = width + gap,
      clearance =
        input.minTraceToPadEdgeClearance ?? input.defaultObstacleMargin ?? 0.075
    const curveShapes: PairedTuningShape[] = ["bipolar", "rounded", "smooth"]
    const needsTangentSegments = pairedArcNeedsTangents({
      width,
      gap,
      clearance,
    })
    if (needsTangentSegments) curveShapes.push("tangent")
    const tightRadius = Math.max(width * 1.2, clearance)
    // Neighbouring tangent lobes turn back within one arc. Points a quarter
    // turn apart are closest, at sqrt(2) radii, and must clear each other.
    let tangentRadius = tightRadius
    if (options.compactLobes)
      tangentRadius = Math.max(tightRadius, (width + clearance) / Math.SQRT2)
    const foldingModes = [false]
    if (options.packMeanders) foldingModes.push(true)
    let accepted: Trace[] | undefined
    for (const folded of foldingModes) {
      if (accepted) break
      for (
        let i = rails[0].coupledSection![0];
        i < rails[0].coupledSection![1] && !accepted;
        i++
      ) {
        const a = rails[0].route[i],
          b = rails[0].route[i + 1],
          span = distance(a, b)
        if (span < width * 8) continue
        const ux = (b.x - a.x) / span,
          uy = (b.y - a.y) / span
        for (
          let j = rails[1].coupledSection![0];
          j < rails[1].coupledSection![1] && !accepted;
          j++
        ) {
          const c = rails[1].route[j],
            d = rails[1].route[j + 1],
            otherSpan = distance(c, d)
          if (
            otherSpan < width * 8 ||
            Math.abs((d.x - c.x) / otherSpan - ux) > 1e-6 ||
            Math.abs((d.y - c.y) / otherSpan - uy) > 1e-6
          )
            continue
          const offset = -(c.x - a.x) * uy + (c.y - a.y) * ux
          if (Math.abs(Math.abs(offset) - spacing) > 1e-6) continue
          const ccwRotationRadians = Math.atan2(uy, ux)
          const localToBoardTransform = compose(
            translate(a.x, a.y),
            rotate(ccwRotationRadians),
          )
          const boardToLocalTransform = inverse(localToBoardTransform)
          const corridor = {
            localToBoardTransform,
            boardToLocalTransform,
            offset,
          }
          const lo =
            Math.max(0, projectAlongCorridor({ point: c }, corridor)) +
            width * 2
          const hi =
            Math.min(span, projectAlongCorridor({ point: d }, corridor)) -
            width * 2
          if (hi - lo < width * 8) continue
          // A shared cell must accommodate both offset rails without reducing
          // either rail's bend radius. Keep the existing candidate order.
          const patterns = pairedTuningPatterns({
            folded,
            packMeanders: options.packMeanders,
            span: hi - lo,
            width,
            clearance,
            spacing,
            curveShapes,
          })
          tuningCandidate: for (const {
            fraction,
            lobes,
            shape,
            side,
          } of patterns) {
            if (++attempted > (options.maxCandidates ?? Infinity))
              throw Error("Coupled tuning candidate budget exhausted")
            const margin = ((hi - lo) * (1 - fraction)) / 2
            const waves = createPairedTuningLobes({
              shape,
              a: corridorCenterPoint(
                { distanceAlongCorridor: lo + margin },
                corridor,
              ),
              b: corridorCenterPoint(
                { distanceAlongCorridor: hi - margin },
                corridor,
              ),
              spacing,
              deficit,
              lobes,
              side,
              minRadius: shape === "tangent" ? tangentRadius : tightRadius,
            })
            if (!waves) continue
            // The first rail is on the opposite side of the signed offset.
            const ordered = offset > 0 ? waves.toReversed() : waves
            const candidate = rails.map((t, k) => {
              const segment = k === 0 ? i : j,
                points = [
                  ...t.route.slice(0, segment + 1),
                  ...ordered[k],
                  ...t.route.slice(segment + 1),
                ]
              const added = points.length - t.route.length
              return {
                ...t,
                coupledSection: [
                  t.coupledSection![0],
                  t.coupledSection![1] + added,
                ] as [number, number],
                curvedSegments: points.slice(1).flatMap((p, n) => {
                  const dx = Math.abs(p.x - points[n].x),
                    dy = Math.abs(p.y - points[n].y)
                  return Math.min(dx, dy) > 1e-8 && Math.abs(dx - dy) > 1e-8
                    ? [n + 1]
                    : []
                }),
                route: points.map((p) => ({
                  ...p,
                  route_type: "wire" as const,
                  layer: (t.route[0] as Wire).layer,
                  width,
                })),
              }
            })
            const copper = [
              ...fixed,
              ...result
                .filter((_, n) => !indices.includes(n))
                .flatMap(routeCopper),
              ...candidate.flatMap(routeCopper),
            ]
            if (
              candidate.some(
                (t, k) =>
                  !new VectorScene(
                    input,
                    input.connections.find(
                      (c) => c.name === t.connection_name,
                    )!,
                    width,
                    copper,
                  ).pathVisible(t.route) ||
                  !tuningPathIsSelfClear(t.route, width + clearance) ||
                  totalTraceLength(input, t) <
                    targets.get(t.connection_name!)! - 1e-6,
              )
            )
              continue
            if (
              Math.abs(
                totalTraceLength(input, candidate[0]) -
                  totalTraceLength(input, candidate[1]),
              ) >
              pair.lengthTolerance + 1e-6
            )
              continue
            accepted = candidate
            break tuningCandidate
          }
        }
      }
    }
    if (!accepted)
      throw Error(
        `No shared tuning corridor for ${pair.connectionNames.join(", ")}`,
      )
    indices.forEach((index, k) => {
      result[index] = accepted![k]
    })
  }
}
