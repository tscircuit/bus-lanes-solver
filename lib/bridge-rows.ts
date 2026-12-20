import { row } from "./corner-rows"
import type { BankContext } from "./find-via-rows"
import type { PlacedBank } from "./nearby-banks"
import { sharesPad } from "./opposed-leads"
import { bankViaClearance } from "./project-bus-bank"
import { reconnectRows, reopenEnds, straightRow } from "./reconnect-rows"
import { placeBank, placeRow, wireRowEnd } from "./row-ends"
import { turnClearance } from "./turned-bus-runs"

export function* bridgeRows({
  placed,
  banks,
  center,
}: {
  placed: PlacedBank[]
  banks: BankContext[]
  center: number
}): Generator<void, boolean> {
  const primary = banks[0]
  const incoming = banks.filter((b) => b.pins.every((p) => p.from.x < p.to.x))
  const left = Math.min(...incoming.map((b) => b.pins[0].to.x))
  const near = incoming.filter((b) => b.pins[0].to.x === left)
  const far = incoming
    .filter((b) => !near.includes(b))
    .sort((a, b) => a.pins[0].from.y - b.pins[0].from.y)
  const [lower, upper] = near.sort(
    (a, b) => a.pins[0].from.y - b.pins[0].from.y,
  )
  const [bottom, middle] = far
  if (
    !lower ||
    !upper ||
    !bottom ||
    !middle ||
    !sharesPad(lower, upper) ||
    !sharesPad(bottom, middle)
  )
    return false
  const front = banks.filter((b) => !incoming.includes(b))
  const tap = front.find((b) => sharesPad(b, lower))
  if (!tap) return false
  for (const bank of front.sort(
    (a, b) =>
      b.pins.length - a.pins.length || Number(b === tap) - Number(a === tap),
  )) {
    if (!(yield* placeBank(placed, bank))) return false
  }
  const { pitch, width, input } = lower
  const gap = width + bankViaClearance(input)
  const spread = pitch + gap
  const span = (lower.pins.length - 1) * pitch
  const level = Math.ceil(Math.max(...primary.pins.map((p) => p.to.y)) + span)
  const edge = Math.floor(left - span)
  const opposite = 2 * center - edge
  const start = Math.floor(opposite - turnClearance(lower))
  const cross = row(lower, "x", edge, level, pitch)
  const over = row(middle, "x", edge, level + 3 * span, -pitch)
  // The first span constrains the crossing during its initial search.
  // It will be shortened and reconnected with its neighbor below.
  const trial = placed.slice()
  const first = yield* straightRow({ placed: trial, end: cross, x: start })
  if (!first) return false
  const lead = yield* wireRowEnd({
    placed,
    bank: lower,
    sites: cross.sites,
    side: "to",
    margin: 60 * pitch,
    fromPads: true,
    dense: false,
  })
  if (!lead || !placeRow({ placed: trial, row: first, landing: lead }))
    return false
  const second = yield* straightRow({ placed: trial, end: over, x: opposite })
  if (!second) return false
  const end = yield* wireRowEnd({
    placed: trial,
    bank: middle,
    sites: over.sites,
    side: "to",
    margin: 75 * pitch,
  })
  if (!end || !placeRow({ placed, row: second, landing: end })) return false
  const across = placed.at(-1)!
  // Split the shared branches along the open half of the corridor.
  // Leave wire space between drills on the return row.
  const inner = (edge + center) / 2
  const high = Math.floor(
    Math.min(...upper.pins.map((p) => p.from.y)) - turnClearance(upper),
  )
  const outer = Math.round(inner - turnClearance(upper))
  const back = row(upper, "x", outer, high, -spread)
  const returning = yield* wireRowEnd({
    placed,
    bank: upper,
    sites: back.sites.map((p) => ({ ...p, x: 2 * center - outer })),
    side: "from",
    margin: 60 * pitch,
    fromPads: true,
  })
  if (!returning) return false
  const pair = [
    { ...first, paths: first.paths.map(([a, b]) => [a, { ...b, x: inner }]) },
    {
      bank: upper,
      launch: returning,
      paths: back.sites.map((p) => [{ ...p, x: 2 * center - outer }, p]),
    },
  ]
  if (!(yield* reconnectRows({ placed, rows: pair, margin: 60 * pitch })))
    return false
  placed.splice(placed.indexOf(across), 1)
  if (!(yield* placeBank(placed, bottom))) return false
  placed.push(across)
  return yield* reopenEnds({
    placed,
    banks: [bottom, tap, middle],
    margin: 105 * pitch,
    primary,
  })
}
