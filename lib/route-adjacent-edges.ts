import { planBank, spanPlan } from "./plan-bank"
import { adjacentEdges, type AdjacentEdges } from "./adjacent-edges"
import { offsetPath } from "./coupled-pair-routing"
import type { PlacedBank } from "./nearby-banks"
import { sharesPad } from "./opposed-leads"
import { oppositeTaps, pairedBreakout } from "./paired-breakout"
import { carriers, reconnectBank, withCopper } from "./reconnect-bank"
import type { RepairedBusDogbones } from "./repair-bus-dogbones"
import { finishBanks } from "./route-field-banks"
import { routePlannedRow } from "./route-planned-row"
import { meanPoint } from "./route-site-row"
import type { Point, SimpleRouteJson } from "./types"

// Leave the shared corner on the outside of the two parallel banks.
// A single diagonal between the perpendicular runs keeps every lane
// clear of the turn and preserves the order at the connector.
function outsidePaths({ outside, pair }: AdjacentEdges): Point[][] | undefined {
  const { pins, pitch } = outside
  const width = (pins.length - 1) * pitch
  const x = Math.round(pair[1].sites.at(-1)!.x)
  const y = Math.round(meanPoint(pins.map((p) => p.from)).y)
  const left = Math.round(Math.max(...pins.map((p) => p.from.x)) + 2 * width)
  const low = Math.round(pins[0].to.y - 1.5 * width)
  const bend = Math.round(
    Math.max(...pair[1].bank.pins.map((p) => p.from.y)) + width,
  )
  const turn = x + y - bend
  if (left >= turn || turn >= x || bend >= low) return
  const spine = [
    { x: left, y },
    { x: turn, y },
    { x, y: bend },
    { x, y: low },
  ]
  return pins.map((_, i) => offsetPath(spine, width / 2 - i * pitch))
}

function* plan(
  input: SimpleRouteJson,
): Generator<void, RepairedBusDogbones | undefined> {
  const next = yield* planBank({ input, reserveBanks: true, bounded: true })
  if (next) return next
  return (
    (yield* spanPlan(input, "local")) ?? (yield* spanPlan(input, "fromVia"))
  )
}
export function* routeAdjacentEdges({
  input,
  requests,
  original,
}: {
  input: SimpleRouteJson
  requests: SimpleRouteJson[]
  original: PlacedBank[]
}): Generator<void, RepairedBusDogbones | undefined> {
  const group = adjacentEdges(requests)
  if (!group) return
  const { wrap, through, turn, pair, outside, banks } = group
  const taps = oppositeTaps(group)
  if (!taps) return
  const [first, second] = taps
  const links = banks.filter((b) => b !== second && sharesPad(b, second))
  const neighbor = links.find((b) =>
    b.pins.every((p) => p.to.y === second.pins[0].to.y),
  )
  const crossing = links.find((b) => b !== neighbor)
  if (!neighbor || !crossing) return
  const paths = outsidePaths(group)
  if (!paths) return
  let placed: PlacedBank[] = []
  for (const { input: request } of [wrap, through]) {
    const next = yield* plan(withCopper(request, placed))
    if (!next) return
    placed.push({ request, plan: next })
  }
  for (const r of [turn, ...pair]) {
    const request = r.bank.input
    const next = yield* routePlannedRow(withCopper(request, placed), r)
    if (!next) return
    placed.push({ request, plan: next })
  }
  // The widest bank kept its bottom channel clear. Now let it escape
  // again with the pins of the outside branch already connected.
  placed = placed.filter((b) => b.request !== through.input)
  const edge = yield* reconnectBank({
    bank: outside,
    paths,
    input: withCopper(outside.input, placed),
  })
  if (!edge) return
  placed.push({ request: outside.input, plan: edge })
  for (const { input: request } of [through, first, crossing]) {
    const next = yield* plan(withCopper(request, placed))
    if (!next) return
    placed.push({ request, plan: next })
  }
  const joint = yield* pairedBreakout({
    input,
    placed,
    original,
    first,
    second,
    neighbor,
  })
  if (!joint) return
  const rest = banks.filter((b) => !joint.some((p) => p.request === b.input))
  const start = joint.length
  for (const bank of rest) {
    const request = bank.input
    const board = withCopper(request, joint)
    let next = yield* plan(board)
    // A tap can lose access after a sibling takes its preferred span.
    // Recover the earlier spine, then negotiate both ends with all copper present.
    if (!next) {
      const i = rest.findIndex(
        (other) => other !== bank && sharesPad(other, bank),
      )
      if (i < 0 || start + i >= joint.length) return
      const early = yield* spanPlan(
        withCopper(request, joint.slice(0, start + i)),
        "fromVia",
      )
      if (early)
        next = yield* reconnectBank({
          input: board,
          bank,
          paths: carriers(bank, early),
        })
    }
    if (!next) return
    joint.push({ request, plan: next })
  }
  return finishBanks(
    input,
    joint.map((b) => b.plan),
  )
}
