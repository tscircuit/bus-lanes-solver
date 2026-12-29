import { assignPaths } from "./crown"
import { leadEnd, pinRow, padPosition } from "./field"
import { routeFan } from "./fan"
import { trim } from "./trim"
import type { BallField, XY, Leg, BranchEnds } from "./model"

function attach(r: Leg, ...ps: XY[]): Leg {
  return { ...r, path: [...r.path, ...ps] }
}

export function* upperBanks(
  g: BranchEnds,
  context: BallField,
): Generator<void, Leg[] | undefined> {
  const { east, west, north } = context.frame
  const pitch = 4

  const { columnRail, upperRail, upper, paths } = g
  const [tap, cap] = upper
  const col = leadEnd(columnRail.at(-1)!)[1]
  const direct = columnRail.filter(
    (t) =>
      leadEnd(t)[1] === col && leadEnd(t)[0] < east && leadEnd(t)[0] > west,
  )
  const guard = columnRail.find(
    (t) => leadEnd(t)[0] === east && leadEnd(t)[1] === col,
  )
  if (!guard) return
  const fixed: import("./model").Keepout[] = columnRail.map((t) =>
    direct.includes(t) ? t : { site: t.site, path: [] },
  )
  fixed.push(attach(guard, [east + 9, col]))
  fixed.at(-1)!.site = null
  for (const x of [east + pitch * 3, east + pitch * 4])
    for (const height of [north - 1, north, north + 1])
      for (const gap of [-2, 2]) {
        const high = height + (upperRail.length - 1) * pitch
        const set = assignPaths(
          {
            pins: pinRow(
              { i: upperRail[0].i, x, y: high, dx: 0, dy: -pitch },
              context,
            ),
            paths,
          },
          context,
        )
        const cross = set.shift()!
        const step = x + pitch * 3 - 1
        const leg = attach(
          cross,
          [step, leadEnd(cross)[1]],
          [step, high],
          cross.site,
        )
        const first = set.find(
          (t) => padPosition(t, context) === padPosition(tap[0], context),
        )
        if (!first) continue
        const y = first.site[1] + gap
        const side = assignPaths(
          {
            pins: pinRow({ i: tap[0].i, x, y, dx: 0, dy: -pitch }, context),
            paths,
          },
          context,
        )
        const top = assignPaths(
          {
            pins: pinRow(
              {
                i: cap[0].i,
                x: cap[0].pad[0],
                y: north + pitch + 1,
                dx: pitch,
                dy: 0,
              },
              context,
            ),
            paths,
          },
          context,
        )
        const inputs = [...set, ...side, ...top]
        const low = [west - 12, col]
        const res = yield* routeFan(
          {
            rs: inputs,
            bounds: [...low, step + 6, high + 6],
            options: {
              fixed: [...fixed, leg],
              fromPads: [true, false],
              passes: 66,
              expansions: 3200000,
            },
          },
          context,
        )
        if (Array.isArray(res))
          return [leg, ...res].map((t) => ({
            ...t,
            path: trim(t.path, context),
          }))
      }
}
