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
import { distance } from "./geometry"
import { VectorScene, routeCopper, type Copper } from "./vector-scene"
import { tuningPathIsSelfClear } from "./length-tuning"
import type {
  ConnectionName,
  SimpleRouteJson,
  Trace,
  Point,
  Wire,
} from "./types"
import { totalTraceLength } from "./total-trace-length"

type DifferentialPair = NonNullable<
  SimpleRouteJson["differentialPairs"]
>[number]

interface SharedTuningCorridor {
  localToBoardTransform: Matrix
  boardToLocalTransform: Matrix
  offset: number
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

/** Tuning patterns tried so far by the pairs of one tuning run. */
export interface PairedTuningBudget {
  attempted: number
  maxCandidates: number
}

/** Most clear patterns compared when a caller ranks them, as for single lanes. */
const MAX_SCORED_PATTERNS = 128

/**
 * Lengthens both rails of a coupled pair with one shared tuning pattern in a
 * straight run of their coupled section, so the rails stay coupled through it.
 * The pattern clears `otherCopper` and brings each rail to its length in
 * `targets` (planar board mm, fixed escapes included). Without a
 * `candidateScore` the first clear pattern is taken; with one, the clear
 * pattern with the lowest score. Returns the two rails in the order of
 * `rails`, or null when no run has room.
 */
export function tunePairInSharedCorridor(params: {
  input: SimpleRouteJson
  pair: DifferentialPair
  /** The pair's two lanes, each with a coupled section. */
  rails: Trace[]
  targets: ReadonlyMap<ConnectionName, number>
  /** Copper of everything but the two rails. */
  otherCopper: Copper[]
  packMeanders?: boolean
  budget: PairedTuningBudget
  candidateScore?: (rails: Trace[]) => number
}): Trace[] | null {
  const { input, pair, rails, targets, otherCopper, budget } = params
  const deficit = Math.max(
    ...rails.map(
      (t) => targets.get(t.connection_name!)! - totalTraceLength(input, t),
    ),
  )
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
  const foldingModes = [false]
  if (params.packMeanders) foldingModes.push(true)
  let best: Trace[] | null = null
  let bestScore = Infinity
  let scored = 0
  for (const folded of foldingModes) {
    for (
      let i = rails[0].coupledSection![0];
      i < rails[0].coupledSection![1];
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
        j < rails[1].coupledSection![1];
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
          Math.max(0, projectAlongCorridor({ point: c }, corridor)) + width * 2
        const hi =
          Math.min(span, projectAlongCorridor({ point: d }, corridor)) -
          width * 2
        if (hi - lo < width * 8) continue
        // A shared cell must accommodate both offset rails without reducing
        // either rail's bend radius. Keep the existing candidate order.
        const patterns = pairedTuningPatterns({
          folded,
          packMeanders: params.packMeanders,
          span: hi - lo,
          width,
          clearance,
          spacing,
          curveShapes,
        })
        for (const { fraction, lobes, shape, side } of patterns) {
          if (++budget.attempted > budget.maxCandidates)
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
            minRadius: Math.max(width * 1.2, clearance),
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
          const copper = [...otherCopper, ...candidate.flatMap(routeCopper)]
          if (
            candidate.some(
              (t) =>
                !new VectorScene(
                  input,
                  input.connections.find((c) => c.name === t.connection_name)!,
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
          if (!params.candidateScore) return candidate
          const score = params.candidateScore(candidate)
          if (score < bestScore) {
            bestScore = score
            best = candidate
          }
          if (!score || ++scored >= MAX_SCORED_PATTERNS) return best
        }
      }
    }
  }
  return best
}
