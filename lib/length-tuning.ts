import { tuningPathIsSelfClear } from "@tscircuit/solver-utils/connection-tree-routing/internals"
import { applyToPoints, rotateDEG } from "transformation-matrix"
import { CopperIndex } from "./copper-index"
import { createTerminalViaClearanceChecker } from "./terminal-via-clearance"
import { fixedRouteLength } from "./route-lengths"
import { distance, length, simplify } from "./geometry"
import { VectorScene, fixedCopper, routeCopper } from "./vector-scene"
import type { SimpleRouteJson, Trace, Point, Wire } from "./types"

/** Generate continuous octilinear tuning patterns while preserving every other
 * lane as hard copper. Revisit blocked lanes after neighboring tuning frees space. */
export function tuneLengths(
  input: SimpleRouteJson,
  traces: Trace[],
  targets: Map<string, number>,
) {
  const fixed = fixedCopper(input)
  function* candidates(t: Trace, scene: VectorScene): Generator<Trace> {
    const connection = input.connections.find(
      (c) => c.name === t.connection_name,
    )!
    // Keep the existing coupled-pair correction path unchanged. Independent
    // lane tuning must not spend additional copper length in its via land.
    const terminalViaCopperIsClear = t.coupledSection
      ? (_path: Point[]) => true
      : createTerminalViaClearanceChecker(input, t)
    const width = (t.route[0] as Wire).width
    const fixedLength = fixedRouteLength(input, connection.name)
    const delta = targets.get(connection.name)! - length(t.route) - fixedLength
    if (delta < 1e-8) {
      yield t
      return
    }
    const clearance =
      input.minTraceToPadEdgeClearance ?? input.defaultObstacleMargin ?? 0.075
    const returnSpacing = Math.max(width + clearance, 3 * width)
    const pitch = 2 * (returnSpacing + 2 * width)
    // Tune the long interior runs before considering short terminal approaches.
    const segments = t.route
      .slice(1)
      .map((p, i) => ({ i, span: distance(t.route[i], p) }))
      .sort((a, b) => b.span - a.span)
    for (const { i } of segments) {
      const a = t.route[i],
        b = t.route[i + 1],
        span = distance(a, b)
      if (span < 0.01) continue
      const ux = (b.x - a.x) / span,
        uy = (b.y - a.y) / span
      // Spread substantial deficits over several lobes without turning small
      // corrections into dozens of microscopic teeth.
      const maximumTeeth = Math.floor((span * 0.9) / pitch)
      const preferredTeeth = Math.min(
        maximumTeeth,
        Math.max(2, Math.ceil(delta / (12 * width))),
      )
      const counts = Array.from({ length: maximumTeeth }, (_, i) => i + 1).sort(
        (a, b) =>
          Math.abs(a - preferredTeeth) - Math.abs(b - preferredTeeth) || b - a,
      )
      for (const teeth of counts) {
        for (const fraction of [0.9, 0.65, 0.4]) {
          const w = (span * fraction) / teeth
          if (w < pitch) continue
          // Size the 45° chamfers from the lobe, leaving a nonzero crown.
          const c = Math.min(
            delta / (2 * teeth),
            w / 10,
            (w / 2 - returnSpacing) / 2,
          )
          const h = delta / (2 * teeth) + 2 * c * (2 - Math.SQRT2)
          for (const phase of [0.5, 0, 1])
            for (const side of [1, -1]) {
              const at = (x: number, y: number) => ({
                x: a.x + ux * x - uy * y * side,
                y: a.y + uy * x + ux * y * side,
              })
              const bump: Point[] = [at(0, 0)]
              for (let tooth = 0; tooth < teeth; tooth++) {
                const offset =
                    span * (1 - fraction) * (0.05 + 0.9 * phase) + tooth * w,
                  gap = w * 0.5
                bump.push(
                  ...[
                    [offset, 0],
                    [offset + c, c],
                    [offset + c, h - c],
                    [offset + 2 * c, h],
                    [offset + gap - 2 * c, h],
                    [offset + gap - c, h - c],
                    [offset + gap - c, c],
                    [offset + gap, 0],
                  ].map(([x, y]) => at(x, y)),
                )
              }
              bump.push(at(span, 0))
              if (!scene.pathVisible(bump)) continue
              const next = simplify([
                ...t.route.slice(0, i),
                ...bump,
                ...t.route.slice(i + 2),
              ])
              if (
                Math.abs(
                  length(next) + fixedLength - targets.get(connection.name)!,
                ) > 1e-6
              )
                continue
              if (
                !terminalViaCopperIsClear(next) ||
                !tuningPathIsSelfClear(next, returnSpacing)
              )
                continue
              yield {
                ...t,
                route: next.map((p) => ({
                  ...p,
                  route_type: "wire",
                  layer: connection.pointsToConnect[0].layer,
                  width,
                })),
              }
            }
        }
      }
    }
  }
  const result = [...traces]
  const pending = new Set(traces.map((_, i) => i))
  let changed = true
  while (pending.size && changed) {
    changed = false
    for (const index of pending) {
      const connection = input.connections.find(
        (c) => c.name === traces[index].connection_name,
      )!
      const scene = new VectorScene(
        input,
        connection,
        (traces[index].route[0] as Wire).width,
        [...fixed, ...result.flatMap(routeCopper)],
      )
      const next = candidates(traces[index], scene).next().value
      if (!next) continue
      result[index] = next
      pending.delete(index)
      changed = true
    }
  }
  if (pending.size)
    throw Error(
      `Insufficient tuning clearance for ${[...pending].map((i) => traces[i].connection_name).join(", ")}`,
    )
  return result
}

export {
  routedPathIsSelfClear,
  tuningPathIsSelfClear,
} from "@tscircuit/solver-utils/connection-tree-routing/internals"
