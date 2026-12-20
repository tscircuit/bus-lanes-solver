import { assignPaths } from "./crown"
import { partitionLeads } from "./tier"
import { leadEnd, pinRow } from "./field"
import { routeFan } from "./fan"
import type { BallField, Leg, BranchEnds, Shelf } from "./model"

export function* ramp(
  g: BranchEnds,
  context: BallField,
): Generator<void, Shelf | undefined> {
  const { west, east, south } = context.frame

  const { outerRail, pair, paths } = g
  const split = partitionLeads(g, context)
  const low = outerRail.filter((t) => leadEnd(t)[0] === west)
  if (low.length < 2 || pair.some((bank) => bank.length < 4)) return
  const front = low[0],
    tail = low[1]
  const rising = [
    front,
    ...outerRail.filter((t) => !low.includes(t)),
    ...split.cross,
  ].sort((a, b) => perimeterOrder(a, east) - perimeterOrder(b, east))
  const k = rising.findIndex((t) => leadEnd(t)[0] > 0)
  const gates = rising.map((r, j) => ({
    ...r,
    site: [west - (j < k ? 3 : 4), south - 5 - j - (j < k ? 0 : k)],
    gate: true,
  }))
  const pitch = east + 2
  const first = west + 1
  const [a, b] = pair
  const primary = assignPaths(
    {
      pins: pinRow(
        { i: a[0].i, x: first, y: south - 2, dx: pitch, dy: 0 },
        context,
      ),
      paths,
    },
    context,
  )
  const secondary = assignPaths(
    {
      pins: pinRow(
        {
          i: b[0].i,
          x: first - 1.5 - (pitch - 0.5),
          y: south - 4,
          dx: pitch - 0.5,
          dy: 0,
        },
        context,
      ),
      paths,
    },
    context,
  )
  const waves = [
    ...gates,
    ...primary.slice(1, -2).map((r, i) => ({
      ...r,
      site: [primary[1].site[0] + i * (pitch - 3), r.site[1]],
    })),
    ...secondary.slice(2, -1).map((r, i) => ({
      ...r,
      site: [secondary[2].site[0] + i * (pitch - 5), r.site[1]],
    })),
  ]
  const start = yield* routeFan(
    {
      rs: waves,
      bounds: [west - 4, south - 61, east + 53, 6],
      options: {
        allowSiblingDrills: true,
        out: (x, y) => y < south - 31 || (x < west - 3 && y > south - 22),
        passes: 90,
        expansions: 2300000,
        fromPads: [true, false],
        rotations: [1, 0],
      },
    },
    context,
  )
  if (!Array.isArray(start)) return
  return {
    gates: start.slice(0, gates.length),
    side: start.slice(gates.length),
    tail,
    k,
    primary,
    secondary,
  }
}

function perimeterOrder(t: Leg, east: number): number {
  const [x, y] = leadEnd(t)
  if (x === east) return east + y
  return x
}
