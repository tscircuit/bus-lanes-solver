import { fromDenseRow, fromDensePad, rotateRow, rotatePad } from "./project"
import { columnExits, toGrid } from "./field"
import { foldRows } from "./fold"
import { outerRows, routeLedge } from "./outer"
import { splitReturn, joinColumns } from "./turn"
import {
  groupRails,
  routeRail,
  routeAbove,
  weave,
  routeBelow,
  placeBridge,
} from "./project"
import { finishOuterBank } from "./finish"
import type { BallField, PlacedBank, PackageRows } from "./model"
import type { RepairedBusDogbones } from "../repair-bus-dogbones"
import { placeBank } from "../row-ends"
import { packageBank } from "../route-bus-bank"
import { finishBanks } from "../route-field-banks"

export function* planColumns(
  groups: PackageRows,
  context: BallField,
): Generator<void, RepairedBusDogbones | undefined> {
  const { requests, input } = context

  const leads = yield* columnExits(groups, context)
  if (!leads) return

  const folded = yield* foldRows(leads, context)
  if (!folded) return
  const cap = yield* outerRows(leads, context)
  if (!cap) return
  const shelf = yield* routeLedge({ g: leads, leads: cap }, context)
  if (!shelf) return
  const turns = yield* splitReturn(
    { g: leads, west: folded, cap, shelf },
    context,
  )
  if (!turns) return
  const lines = joinColumns(
    { g: leads, west: folded, r: cap, shelf, turns },
    context,
  )
  if (!lines) return
  const rows = groupRails(lines, context)
  if (!rows) return
  const trunk = rows[leads.returnRow[0].i],
    adjacent = rows[leads.adjacent[0].i],
    edge = rows[leads.edge[0].i]
  const crossing = rows[leads.crossRow[0].i],
    straight = rows[leads.outerRow[0].i]
  const arms = leads.arms
    .map((t) => rows[t[0].i])
    .sort((a, b) => a.sites[0].x - b.sites[0].x)
  const taps = leads.branches
    .map((t) => rows[t[0].i])
    .sort((a, b) => b.sites[0].x - a.sites[0].x || a.sites[0].y - b.sites[0].y)
  const [inner, outer, low, high] = taps
  const capTap = rows[leads.tap[0].i]
  const [south, north] = arms
  const ends: number[] = []

  ends[inner.i] = snapToPitch(inner.origin[0])
  ends[capTap.i] = snapToPitch(capTap.origin[0])
  ends[outer.i] = ends[capTap.i] + 2 * outer.sites.length
  ends[north.i] = (ends[inner.i] + ends[capTap.i]) / 2
  ends[trunk.i] = trunk.origin[0] - trunk.sites.length + 2
  ends[adjacent.i] = 0
  ends[edge.i] = snapToPitch(edge.origin[0]) - edge.sites.length + 1
  ends[low.i] = ends[south.i] =
    snapToPitch(edge.origin[0]) - 2 * edge.sites.length
  ends[high.i] = ends[low.i] - 8
  ends[straight.i] = straight.origin[1] + 2 * (leads.crossRow.length + 1) * 2.5
  ends[crossing.i] = straight.origin[1] + 3 * (leads.crossRow.length + 1) * 2.5

  const placed: PlacedBank[] = []

  for (const r of [inner, capTap, outer])
    if (!(yield* routeRail({ placed, rows, ends, r }, context))) return
  const last = yield* routeRail({ placed, rows, ends, r: trunk }, context)
  if (!last) return
  ends[trunk.i] = last
  if (
    !(yield* routeAbove(
      {
        placed,
        rows,
        ends,
        r: adjacent,
        laneEnd: last,
        leftBound: ends[low.i] - 2,
      },
      context,
    ))
  )
    return

  if (
    !(yield* routeRail(
      {
        placed,
        rows,
        ends,
        r: edge,
        options: {
          margin: 17,
          modes: [fromDenseRow, fromDensePad, rotateRow, rotatePad],
          limit: 10200000,
          passes: 121,
        },
      },
      context,
    ))
  )
    return
  if (
    !(yield* weave({ placed, rows, ends, group: [south, low, high] }, context))
  )
    return

  if (
    !(yield* routeRail(
      {
        placed,
        rows,
        ends,
        r: north,
        options: { margin: 45, passes: 60, limit: 4800000 },
      },
      context,
    ))
  )
    return
  const far = yield* routeRail(
    {
      placed,
      rows,
      ends,
      r: straight,
      options: { passes: 60, limit: 4800000 },
    },
    context,
  )
  if (!far) return
  if (
    !(yield* routeBelow(
      { placed, rows, ends, r: crossing, yCross: far },
      context,
    ))
  )
    return

  const others = requests
    .filter((r) => !placed.some((p) => p.request === r))
    .map(packageBank)
    .filter((b) => b !== undefined)
  const back = others.find((b) => toGrid(b.pins[0].from, context)[0] > 0)
  if (!back) return
  const left = others.flatMap((b) =>
    b.pins.map((p) => toGrid(p.to, context)[0]),
  )
  const pending = others.filter((b) => b !== back)

  // Route the widest remaining connectors before closing the crossing.
  const before = pending.filter((b) => b.pins.length >= crossing.sites.length)
  const after = pending.filter((b) => b.pins.length < crossing.sites.length)
  for (const b of [...before, back, ...after]) {
    if (b === back) {
      if (!(yield* placeBridge({ placed, bank: b, bounds: left }, context)))
        return
      continue
    }
    if (
      b.pins.length === south.sites.length &&
      (yield* finishOuterBank({ placed, b }, context))
    )
      continue
    if (!(yield* placeBank(placed, b))) return
  }
  return finishBanks(
    input,
    placed.map((p) => p.plan),
  )
}

function snapToPitch(x: number): number {
  return Math.round(x / 4) * 4
}
