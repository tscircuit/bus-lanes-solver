import { escapeRows, row, type CornerRow } from "./corner-rows"
import { extendFieldRow } from "./extend-field-row"
import { getBusBank } from "./get-bus-bank"
import { placedPorts, sharedPortCount, type PlacedBank } from "./nearby-banks"
import { padExit } from "./project-bus-bank"
import { packageBank } from "./route-bus-bank"
import { turnClearance } from "./turned-bus-runs"
import type { SimpleRouteJson } from "./types"

// The connector is straight but the package pins turn a corner. Put the
// drills outside the first edge so the last leads can turn into the row
// without passing through the drills of the first leads.
function outsideRow(request: SimpleRouteJson): CornerRow | undefined {
  const straight = getBusBank(request.connections)
  const bank = packageBank(request)
  if (!straight || !bank) return
  const { along, across } = straight
  const { pins, pitch } = bank
  const { from, to, connection } = pins[0]
  const last = pins.at(-1)!.to
  const exit = padExit(request, { terminal: to, connection })
  if (exit?.axis !== along || from !== straight.pins[0].from) return
  const outward = Math.sign(to[along] - from[along])
  const order = Math.sign(last[across] - to[across])
  if (!order || (to[along] - last[along]) * outward <= 0) return
  if (
    pins.some((p) => p.to[along] !== to[along] && p.to[across] !== last[across])
  )
    return
  const clearance = turnClearance(bank)
  const level = Math.round((to[along] + outward * clearance) / pitch) * pitch
  const first = Math.round((to[across] + order * clearance) / pitch) * pitch
  return row(bank, along, level, first, order * pitch)
}

// A tap with mostly independent pads needs its own way out before a
// larger bank fences it in. A majority-shared tap can follow the trunk.
function orderTaps(requests: SimpleRouteJson[]): SimpleRouteJson[] {
  const pending = requests.slice()
  const ordered: SimpleRouteJson[] = []
  while (pending.length) {
    const current = pending.shift()!
    const ports = placedPorts([{ request: current }])
    for (const tap of pending.toReversed()) {
      const shared = sharedPortCount(tap, ports)
      if (!shared || shared * 2 >= tap.connections.length) continue
      ordered.push(tap)
      pending.splice(pending.indexOf(tap), 1)
    }
    ordered.push(current)
  }
  return ordered
}

export function* routeOuterCorner({
  requests,
  previous,
  anchor,
}: {
  requests: SimpleRouteJson[]
  previous: Map<SimpleRouteJson, PlacedBank>
  anchor: SimpleRouteJson
}): Generator<
  void,
  { placed: PlacedBank[]; pending: SimpleRouteJson[] } | undefined
> {
  for (const request of requests) {
    if (previous.has(request)) continue
    const corner = outsideRow(request)
    if (!corner) continue
    const drillRows = yield* escapeRows({
      input: request,
      rows: [corner],
      layout: "dense",
      margin: 30 * corner.bank.pitch,
    })
    if (!drillRows) continue
    const plan = yield* extendFieldRow({
      ...drillRows[0],
      bend: true,
      reserved: [],
    })
    if (!plan) continue
    const placed = [{ request, plan }]
    const rest = requests.filter((r) => r !== request && r !== anchor)
    if (request === anchor) return { placed, pending: orderTaps(rest) }
    const ports = placedPorts([{ request: anchor }])
    const taps = rest.filter((r) => sharedPortCount(r, ports) > 0)
    const others = rest.filter((r) => !taps.includes(r))
    return { placed, pending: [anchor, ...taps, ...orderTaps(others)] }
  }
}
