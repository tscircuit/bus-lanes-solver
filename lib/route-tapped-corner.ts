import { snapToPitch, row, escapeRows } from "./corner-rows"
import { linkOffsets } from "./offset-corridor"
import { wireRowEnd } from "./row-ends"
import { meanPoint } from "./route-site-row"
import { withCopper } from "./route-package-rows"
import { extendFieldRow } from "./extend-field-row"
import type { BankContext } from "./find-via-rows"
import type { PlacedBank } from "./nearby-banks"
import { diagonalTap, linkOutside, spreadTap } from "./diagonal-tap"

export interface TappedCorner {
  main: BankContext
  side: BankContext
  tap: BankContext
  outside: BankContext
}

export function* routeTappedCorner(
  placed: PlacedBank[],
  corner: TappedCorner,
): Generator<void, boolean> {
  const { main, side, tap, outside } = corner
  const { pins, pitch, width, input } = main
  const right = Math.max(...pins.map((p) => p.to.x))
  const top = Math.max(...pins.map((p) => p.to.y))
  const radius = ((pins.length - 1) * pitch) / 2
  const x = snapToPitch(right + 3 * pitch + width, pitch)
  const y = snapToPitch(top - (x - right) + 1e-6, pitch) + radius
  const first = row(main, "x", x, y, -pitch)
  const second = row(
    side,
    "x",
    x + 3 * pitch,
    y - 2 * radius + 3 * pitch,
    pitch,
  )
  const spur = row(
    tap,
    "x",
    x - 2 * radius - 2 * pitch,
    snapToPitch(tap.pins[0].to.y, pitch),
    1.5 * pitch,
  )
  const diagonal = yield* diagonalTap(tap, outside)
  if (!diagonal) return false
  const rows = yield* escapeRows({
    input,
    rows: [first, second, spur],
    margin: Math.ceil(4 * radius + 3 * pitch),
    layout: "tap",
  })
  if (!rows) return false
  const landing = spreadTap(rows[2].approaches, diagonal.pitch)
  if (!landing) return false
  const start = meanPoint(pins.map((p) => p.from))
  const sites = row(
    main,
    "y",
    snapToPitch(start.y + 2 * radius, pitch),
    snapToPitch(start.x, pitch) - radius,
    pitch,
  ).sites
  const launch = yield* wireRowEnd({
    placed,
    bank: main,
    sites,
    side: "from",
    margin: Math.ceil(8 * radius),
    fromPads: true,
    dense: false,
  })
  if (!launch) return false
  const unit = pitch * 2
  const linked = yield* linkOffsets({
    placed,
    bank: main,
    launch,
    landing: rows[0].approaches,
    unit,
    reserved: landing.map((p) => p.at(-1)!),
  })
  if (!linked) return false
  const arm = withCopper(
    rows[1],
    placed.map((p) => p.plan),
    placed.flatMap((p) => p.request.connections),
  )
  if (!arm) return false
  const plan = yield* extendFieldRow({ ...arm, reserved: [], bend: false })
  if (!plan) return false
  placed.push({ request: side.input, plan })
  if (
    !(yield* linkOffsets({
      placed,
      bank: tap,
      launch: diagonal.inner,
      landing,
      unit,
    }))
  )
    return false
  return yield* linkOutside({
    placed,
    bank: outside,
    launch: diagonal.outer,
    radius: diagonal.radius,
  })
}

import { placedPorts, sharedPortCount } from "./nearby-banks"
import { distance } from "./geometry"

function tappedCorner(banks: BankContext[]): TappedCorner | undefined {
  for (const main of banks) {
    const edge = placedPorts([{ request: main.input }])
    const linked = banks.filter(
      (b) => b !== main && sharedPortCount(b.input, edge) > 0,
    )
    const side = linked.find(
      (b) => sharedPortCount(b.input, edge) < b.pins.length,
    )
    const tap = linked.find(
      (b) => sharedPortCount(b.input, edge) === b.pins.length,
    )
    if (!side || !tap) continue
    const center = meanPoint(tap.pins.map((p) => p.from))
    const reach = Math.max(...tap.pins.map((p) => distance(p.from, center)))
    const outside = banks.find(
      (b) =>
        b !== tap &&
        b !== main &&
        b !== side &&
        b.pins.every((p) => distance(center, p.from) < 2 * reach),
    )
    if (outside) return { main, side, tap, outside }
  }
}
export function* reserveTappedCorner(
  placed: PlacedBank[],
  banks: BankContext[],
): Generator<void, void> {
  const corner = tappedCorner(banks)
  if (!corner) return
  const trial = placed.slice()
  if (yield* routeTappedCorner(trial, corner))
    placed.push(...trial.slice(placed.length))
}
