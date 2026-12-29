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
import { padKey, type PadKey } from "./pad-array"
import type { BankContext, BallField, PlacedBank, PackageRows } from "./model"
import { placeBank } from "../row-ends"
import { packageBank } from "../route-bus-bank"

export function* planColumns(
  groups: PackageRows,
  context: BallField,
): Generator<void, PlacedBank[] | undefined> {
  const { requests } = context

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
  const returnTaps = taps.filter((r) => leads.returnDepth[r.i] > 0)
  const forward = taps.filter((r) => leads.returnDepth[r.i] === 0)
  if (forward.length > 2) return
  const inner = forward.find((r) => r.origin[1] <= context.frame.north)
  const outer = forward.find((r) => r !== inner)
  const capTap = leads.tap[0] && rows[leads.tap[0].i]
  const [south, north] = arms
  const ends: number[] = []

  // Center the arm between neighboring launches. With one neighbor,
  // leave a pad pitch beyond the width of its drill row.
  const neighbor = capTap ?? outer
  const padPitch = context.pitch / context.unit
  const clearance = 2 * north.sites.length + padPitch
  if (!inner && !neighbor) return
  if (inner) {
    ends[inner.i] = snapToPitch(inner.origin[0])
    ends[north.i] = ends[inner.i] + clearance
  }
  if (neighbor) {
    const anchor = snapToPitch(neighbor.origin[0])
    if (capTap) ends[capTap.i] = anchor
    if (outer) ends[outer.i] = anchor + 2 * outer.sites.length
    ends[north.i] = anchor - clearance
    if (inner) ends[north.i] = (ends[inner.i] + anchor) / 2
  }
  ends[trunk.i] = trunk.origin[0] - trunk.sites.length + 2
  ends[adjacent.i] = 0
  ends[edge.i] = snapToPitch(edge.origin[0]) - edge.sites.length + 1
  const left = snapToPitch(edge.origin[0]) - 2 * edge.sites.length
  ends[south.i] = left
  // Keep the launch stagger tied to the pad rows. Removing a lower tap
  // must not pull the next one in front of the crossing.
  const firstY = Math.min(
    leads.branches[0][0].pad[1],
    leads.edge[0].pad[1] - padPitch,
  )
  for (const tap of returnTaps) {
    const pad = toGrid(tap.bank.pins[0].to, context)
    ends[tap.i] = left - (pad[1] - firstY)
  }
  ends[straight.i] = straight.origin[1] + 2 * (leads.crossRow.length + 1) * 2.5
  ends[crossing.i] = straight.origin[1] + 3 * (leads.crossRow.length + 1) * 2.5

  const placed: PlacedBank[] = []

  const launches = []
  if (inner) launches.push(inner)
  if (capTap) launches.push(capTap)
  if (outer) launches.push(outer)
  for (const r of launches)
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
        leftBound: left - 2,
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
    !(yield* weave(
      { placed, rows, ends, group: [south, ...returnTaps] },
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
  if (!(yield* placeConnectors({ placed, others }, context))) return
  return placed
}

function snapToPitch(x: number): number {
  return Math.round(x / 4) * 4
}

// Connect the local banks first. Branches can then share their pad
// escapes before a crossing cuts off the last approach.
function* placeConnectors(
  { placed, others }: { placed: PlacedBank[]; others: BankContext[] },
  context: BallField,
): Generator<void, boolean> {
  const served = new Set<PadKey>()
  const crossings: BankContext[] = []
  const taps: BankContext[] = []
  const { x } = context.origin
  for (const bank of others) {
    if (bank.pins.every(({ from, to }) => from.x > x && to.x < x)) {
      crossings.push(bank)
      continue
    }
    if (bank.pins.every((p) => served.has(padKey(p.to)))) {
      taps.push(bank)
      continue
    }
    if (!(yield* placeBank(placed, bank))) return false
    for (const pin of bank.pins) served.add(padKey(pin.to))
  }
  for (const b of taps) {
    if (yield* finishOuterBank({ placed, b }, context)) continue
    if (!(yield* placeBank(placed, b))) return false
  }
  const bounds = others.flatMap((bank) =>
    bank.pins.map((p) => toGrid(p.to, context)[0]),
  )
  for (const bank of crossings) {
    if (yield* placeBridge({ placed, bank, bounds }, context)) continue
    if (!(yield* placeBank(placed, bank))) return false
  }
  return true
}
