import { channelRows, type Channel, type PlannedRow } from "./channel-rows"
import { row } from "./corner-rows"
import type { BankContext } from "./find-via-rows"
import { type PlacedBank, placedPorts, sharedPortCount } from "./nearby-banks"
import { sharesPad } from "./opposed-leads"
import { packageBank } from "./route-bus-bank"
import { turnClearance } from "./turned-bus-runs"
import type { SimpleRouteJson } from "./types"

// Follow a shared terminal through all of its branches before an unrelated
// group can occupy the last space between that terminal and the next row.
function connectedBanks(
  root: BankContext,
  remaining: Set<BankContext>,
): BankContext[] {
  const order = [root]
  remaining.delete(root)
  const pads = placedPorts([{ request: root.input }])
  for (const bank of remaining) {
    const common = sharedPortCount(bank.input, pads)
    if (!common) continue
    // A single shared contact leaves a short spur free to follow later.
    if (common === 1 && bank.pins.length < root.pins.length) continue
    order.push(...connectedBanks(bank, remaining))
  }
  return order
}

// Stagger the departure of adjacent rows heading in the same direction.
// The shorter bank runs along the outside of the wider bank's fan.
function staggerEnds({
  primary,
  adjacent,
  channel,
}: {
  primary: BankContext
  adjacent: BankContext
  channel: Channel
}): PlannedRow[] {
  const { side } = channel
  const along = side === "x" ? "y" : "x"
  const { pins, pitch } = primary
  const start = pins[0].to
  const sx = Math.sign(pins.at(-1)!.to[side] - start[side])
  const sy = Math.sign(pins[0].from[along] - start[along])
  const lead = turnClearance(primary)
  const first = Math.round(start[side] + sx * lead)
  const level = sy * Math.ceil(sy * start[along] + 2 * lead + pitch)
  const end = Math.round(start[along] + sy * 40 * pitch)
  return [
    row(primary, along, level, first, sx * pitch),
    row(adjacent, side, first + sx * Math.round(lead), end, -sy * pitch),
  ]
}

export function planChannel({
  requests,
  placed,
}: {
  requests: SimpleRouteJson[]
  placed: PlacedBank[]
}):
  | {
      placed: PlacedBank[]
      pending: SimpleRouteJson[]
      rows: Map<SimpleRouteJson, PlannedRow>
    }
  | undefined {
  const banks: BankContext[] = []
  for (const request of requests) {
    const bank = packageBank(request)
    if (!bank) return
    banks.push(bank)
  }
  const open = banks.filter((b) => !placed.some((p) => p.request === b.input))
  const channel = open
    .map((b) => channelRows(b, banks))
    .find((c) => c !== undefined)
  if (!channel) return
  const { side, width } = channel
  const along = side === "x" ? "y" : "x"
  const remaining = new Set(banks)
  const rows = new Map<SimpleRouteJson, PlannedRow>()
  const order: BankContext[] = []
  for (const r of channel.rows) {
    rows.set(r.bank.input, r)
    order.push(r.bank)
    remaining.delete(banks.find((b) => b.input === r.bank.input)!)
  }
  // Keep wide independent corridors which already span the package.
  const keep: PlacedBank[] = []
  const edges = new Set<number>()
  for (const b of remaining) {
    const head = b.pins[0].to
    if (b.pins.some((p) => p.to[side] !== head[side])) continue
    if (Math.abs(head[along] - b.pins.at(-1)!.to[along]) < width) continue
    if (banks.some((q) => q !== b && sharesPad(b, q))) continue
    const old = placed.find((p) => p.request === b.input)
    if (!old) continue
    keep.push(old)
    edges.add(head[side])
    remaining.delete(b)
  }
  for (const b of remaining) {
    if ([...remaining].some((q) => q !== b && sharesPad(b, q)))
      order.push(...connectedBanks(b, remaining))
  }
  const sideRows: BankContext[] = []
  for (const b of remaining) {
    if (
      b.pins.every((p) => p.to[side] === b.pins[0].to[side]) &&
      edges.has(b.pins[0].to[side])
    ) {
      sideRows.push(b)
      remaining.delete(b)
    }
  }
  for (const primary of remaining) {
    order.push(primary)
    remaining.delete(primary)
    const p = primary.pins[0]
    if (!primary.pins.every((pin) => pin.to[along] === p.to[along])) continue
    const adjacent = [...remaining].find(
      (b) =>
        b.pins.every((pin) => pin.to[along] === p.to[along]) &&
        (b.pins[0].from[along] - p.to[along]) * (p.from[along] - p.to[along]) >
          0,
    )
    if (!adjacent) continue
    order.splice(order.length - 1, 0, ...sideRows.splice(0))
    for (const r of staggerEnds({ primary, adjacent, channel }))
      rows.set(r.bank.input, r)
    order.push(adjacent)
    remaining.delete(adjacent)
    for (const other of remaining) {
      if (other.pins.some((pin) => pin.to[along] !== p.to[along])) continue
      order.push(other)
      remaining.delete(other)
    }
  }
  order.push(...sideRows)
  return { placed: keep, pending: order.map((b) => b.input), rows }
}
