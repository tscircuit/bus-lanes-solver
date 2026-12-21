import type { BankContext } from "./find-via-rows"
import { wrappedChannel } from "./wrapped-channel"
import { routeWrappedChannel } from "./route-wrapped-channel"
import { bypassCorner } from "./corner-bypass"
import { bridgeRows } from "./bridge-rows"
import { packageBank } from "./route-bus-bank"
import { placeBank } from "./row-ends"
import { sharesPad } from "./opposed-leads"
import { finishBanks } from "./route-field-banks"
import { meanPoint } from "./route-site-row"
import type { PlacedBank } from "./nearby-banks"
import type { SimpleRouteJson } from "./types"
import type { RepairedBusDogbones } from "./repair-bus-dogbones"

// Route the far side of the channel first. A shared pad's second
// branch has priority over an unrelated bank on the same side.
function* followEdge(
  placed: PlacedBank[],
  banks: BankContext[],
): Generator<void, boolean> {
  const remaining = new Set(banks)
  for (const b of remaining) {
    if (!(yield* placeBank(placed, b))) return false
    remaining.delete(b)
    for (const tap of remaining) {
      if (!sharesPad(tap, b)) continue
      if (!(yield* placeBank(placed, tap))) return false
      remaining.delete(tap)
    }
  }
  return true
}

function* passChannel({
  placed,
  banks,
  boundary,
}: {
  placed: PlacedBank[]
  banks: BankContext[]
  boundary: number
}): Generator<void, boolean> {
  const left = Math.min(...banks.flatMap((b) => b.pins.map((p) => p.to.x)))
  const edge = banks.filter((b) => b.pins.every((p) => p.to.x === left))
  const cross = banks.find((b) =>
    b.pins.every((p) => p.to.y === b.pins[0].to.y),
  )
  if (!edge.length || !cross) return false
  const others = banks.filter((b) => b !== cross && !edge.includes(b))
  const [main, side, ...taps] = others
  if (!main || !side) return false
  if (!(yield* followEdge(placed, edge))) return false
  if (!(yield* placeBank(placed, main))) return false
  return yield* bypassCorner({ placed, side, cross, taps, boundary })
}

export function* routeChannelBanks(
  input: SimpleRouteJson,
  requests: SimpleRouteJson[],
): Generator<void, RepairedBusDogbones | undefined> {
  const banks: BankContext[] = []
  for (const request of requests) {
    const bank = packageBank(request)
    if (!bank) return
    banks.push(bank)
  }
  const channel = wrappedChannel(banks[0], banks)
  if (!channel) return
  const placed = yield* routeWrappedChannel(input, channel)
  if (!placed) return
  const rest = banks.filter((b) => !placed.some((p) => p.request === b.input))
  const pins = channel.inside.bank.pins
  const center = (pins[0].to.x + pins.at(-1)!.to.x) / 2
  const west = rest.filter((b) => b.pins.every((p) => p.to.x < center))
  const east = rest.filter((b) => !west.includes(b))
  const end = placed.at(-1)!.plan
  const boundary = meanPoint(end.traces.map((t) => t.route[0])).x
  if (west.length && !(yield* passChannel({ placed, banks: west, boundary })))
    return
  if (east.length && !(yield* bridgeRows({ placed, banks: east, center })))
    return
  if (
    placed.length !== requests.length ||
    new Set(placed.map((b) => b.request)).size !== requests.length
  )
    return
  return finishBanks(
    input,
    placed.map((p) => p.plan),
  )
}
