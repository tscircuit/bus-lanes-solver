import { leadEnd, padPosition } from "./field"
import { checkLeads } from "./turn"
import { routeFan } from "./fan"
import { trim } from "./trim"
import type { BallField, Leg, BranchEnds, Split } from "./model"

export function partitionLeads(g: BranchEnds, context: BallField): Split {
  const { west, east, south } = context.frame

  const { columnRail } = g
  const direct = columnRail.filter((t) => t.site[0] > west)
  const horizontal = columnRail.filter((t) => !direct.includes(t))
  const right = horizontal
    .filter((t) => leadEnd(t)[0] === east)
    .sort((a, b) => leadEnd(b)[1] - leadEnd(a)[1])
  const left = horizontal.filter((t) => leadEnd(t)[0] === west)
  const cross = horizontal.filter((t) => leadEnd(t)[1] === south)
  return { direct, right, left, cross }
}

export function* shoulders(
  { g, upper, split }: { g: BranchEnds; upper: Leg[]; split: Split },
  context: BallField,
): Generator<void, Leg[] | undefined> {
  const { east, west } = context.frame

  const { columnRail } = g
  const { direct, right, left, cross } = split
  if (!direct.length || !right.length || !upper.length) return
  const z = direct[0].site[1]
  const head = right[0]
  const extent = upper[0].site
  const fixed = [...direct, ...upper]

  for (const across of [6, 7, 8])
    for (const lead of [2, 3, 4, 5, 6]) {
      const x = extent[0] + across,
        y = extent[1] - lead
      const path = [
        ...head.path,
        [x, z],
        [x, y],
        [2, y],
        [head.site[0] + 1.5, y + head.site[0] - 0.5],
        [head.site[0] + 1.5, z + 1.5],
        head.site,
      ]
      const arm = { ...head, path }
      if (!checkLeads(fixed.concat(arm), context)) continue
      const maxBar = extent[1] + 10
      const turn = east + 45
      const stems = right.slice(1).map((t, i) => {
        const h = leadEnd(t)[1]
        const b = turn + i
        const shared = g.pair
          .flat()
          .filter(
            (q) => padPosition(q, context) === padPosition(t, context),
          ).length
        const edge = east + (shared ? 21 - 7 * (2 - shared) : 10 - 2 * i)
        const delta = shared ? 8 + 10 * (2 - shared) : 2 - i
        const u = maxBar + i
        const path = [
          ...t.path,
          [edge, h],
          [edge + delta, h - delta],
          [b, h - delta],
          [b, u],
          [x - 1.5 - i, u],
          [x - 11 - i, u - 9.5],
          [1 - i, u - 9.5],
        ]
        return { ...t, path }
      })
      const qs = left.concat(cross).map((t) => ({ ...t, path: [] }))
      const outer = yield* routeFan(
        {
          rs: stems,
          bounds: [columnRail[0].site[0] - 10, z - 5, 5, maxBar + 8],
          options: {
            fixed: [...fixed, arm, ...qs],
            out: (a, b) => a > 1 || (a <= east && b < z - 2 && a > west),
            fromPads: [true, false],
            passes: 80,
            rotations: [1, 2, 4],
            expansions: 3200000,
          },
        },
        context,
      )
      if (!Array.isArray(outer)) continue
      const all = [
        ...fixed,
        arm,
        ...outer.map((t) => ({ ...t, path: trim(t.path, context) })),
      ]

      if (checkLeads(all, context)) return all
    }
}
