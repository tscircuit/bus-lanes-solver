import { joinSideRows } from "./side-rows"
import { leadEnd, padPosition } from "./field"
import { routeFan } from "./fan"
import { trim } from "./trim"
import { branchExits } from "./crown"
import { ramp } from "./portal"
import { lockBranches } from "./latch"
import { upperBanks } from "./north"
import { shoulders, partitionLeads } from "./tier"
import type {
  BallField,
  Subgroups,
  XY,
  Leg,
  BranchEnds,
  Shelf,
  Locks,
} from "./model"

function* closeBranches(
  { g, r, f, shoulder }: { g: BranchEnds; r: Shelf; f: Locks; shoulder: Leg[] },
  context: BallField,
): Generator<void, Leg[] | undefined> {
  const { input, unit } = context
  const { west, north, east } = context.frame

  const { wrap, direct, shapes } = f
  if (wrap.length < 2 || direct.length < 2) return
  const limit = leadEnd(wrap[0])
  const [outer, inner] = wrap
  const viaX = direct[0].site[0]
  const pitch = direct[1].site[0] - viaX
  const drillGap = Math.round(
    (2 *
      (input.minViaPadDiameter! / 2 +
        input.defaultObstacleMargin! +
        input.minTraceWidth / 2)) /
      unit,
  )
  const halfGap = drillGap / 2
  // Bring the two return tracks back on either side of the open slot.
  const top = elbow(inner, viaX - halfGap)
  const [xEnd, yEnd] = top.site
  const y = yEnd + pitch + 1
  top.path.push([leadEnd(top)[0], y], [xEnd - 2, y], [xEnd, y - 2], top.site)
  const base = elbow(outer, viaX + 0.5)
  const [baseX, level] = base.site
  const gapX = viaX + pitch / 2 + 0.25
  const rise = level - drillGap
  base.path.push(
    [leadEnd(base)[0], rise],
    [gapX, rise + gapX - leadEnd(base)[0]],
    [gapX, level + 1],
    [gapX + 0.5, level + halfGap],
    [baseX - halfGap, level + halfGap],
    base.site,
  )
  const side = yield* routeFan(
    {
      rs: direct,
      bounds: [limit[0], 0, west, north],
      options: {
        fixed: [...shoulder, ...shapes, top, base],
        passes: 68,
        fromPads: [true, false],
        rotations: [1, 0, 2, 3],
        expansions: 900000,
      },
    },
    context,
  )
  if (!Array.isArray(side)) return
  const fits: Leg[] = [...side, top, base]
  const board = [
    ...shapes,
    ...shoulder,
    ...fits.map((t) => ({ ...t, path: trim(t.path, context) })),
  ]
  const { primary: a, secondary: b } = r
  const tight = [
    finishLead(
      {
        pin: { ...a[0], path: lower(a[0], west) },
        points: [[a[0].site[0], -1]],
      },
      context,
    ),
    finishLead(
      {
        pin: { ...b[1], path: lower(b[1], west) },
        points: [
          [west + 2, -2.5],
          [b[1].site[0], -5],
        ],
      },
      context,
    ),
    finishLead(
      {
        pin: { ...b[0], path: lower(b[0], west) },
        points: [[west - 6, b[0].site[1]]],
      },
      context,
    ),
  ]
  const last: Leg[] = []
  for (const t of [a.at(-2)!, b.at(-1)!, a.at(-1)!]) {
    const main = shoulder.find(
      (x) => padPosition(x, context) === padPosition(t, context),
    )
    if (!main) return
    const step = main.path.findIndex(([x]) => x > east + 22)
    if (step < 0) return
    const v = main.path[step][1]
    const u = t.site[0]
    const delta = t === a.at(-1)! ? Math.abs(t.site[1] - v) : 0
    last.push(
      finishLead(
        {
          pin: { ...t, path: main.path.slice(0, step + 1) },
          points: [[u - delta, v]],
        },
        context,
      ),
    )
  }

  return yield* joinSideRows(
    { shelf: r, outer: g.outerRail, board: [...board, ...tight, ...last] },
    context,
  )
}

export function* planBranchLeads(
  family: Subgroups,
  context: BallField,
): Generator<void, Leg[] | undefined> {
  const g = yield* branchExits(family, context)
  if (!g) return
  const r = yield* ramp(g, context)
  if (!r) return
  const f = lockBranches({ g, r, southTap: family.southTap }, context)
  if (!f) return
  const upper = yield* upperBanks(g, context)
  if (!upper) return
  const shoulder = yield* shoulders(
    { g, upper, split: partitionLeads(g, context) },
    context,
  )
  if (!shoulder) return
  return yield* closeBranches({ g, r, f, shoulder }, context)
}

function elbow(t: Leg, x: number): Leg {
  const [start, y] = leadEnd(t)
  return { ...t, path: [...t.path, [x, y + x - start]] }
}

function lower(t: Leg, west: number): XY[] {
  return [...t.path.slice(0, -1), [west + 2, 2], [west + 2, 0]]
}

function finishLead(
  { pin, points }: { pin: Leg; points: XY[] },
  context: BallField,
): Leg {
  return { ...pin, path: trim([...pin.path, ...points, pin.site], context) }
}
