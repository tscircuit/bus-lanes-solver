import { row, escapeRows } from "./corner-rows"
import type { BankContext } from "./find-via-rows"
import type { PlacedBank } from "./nearby-banks"
import { offsetPath } from "./coupled-pair-routing"
import { freeEnd, withCopper as reserveRows } from "./route-package-rows"
import { extendFieldRow } from "./extend-field-row"
import { withCopper } from "./reconnect-bank"
import { placeRow, wireRowEnd } from "./row-ends"
import { meanPoint } from "./route-site-row"
import { bankViaClearance, padExit } from "./project-bus-bank"

interface Bypass {
  side: BankContext
  cross: BankContext
  taps: BankContext[]
  boundary: number
  placed: PlacedBank[]
}

// Shift the fan together so a perpendicular bank can pass under its
// first drill. A separate bevel on each track would change the pitch.
function* offsetFan(
  { side, placed }: Bypass,
  low: number,
): Generator<void, boolean> {
  const { pins, pitch, input, width } = side
  const first = pins[0].to
  const gap = width + bankViaClearance(input)
  const exit = padExit(input, {
    connection: pins[0].connection,
    terminal: first,
  })
  if (!exit) return false
  const shift = low - first.y
  const x = first.x + exit.reach - input.minViaPadDiameter! / 2
  const end = row(side, "x", x + shift + gap, low, pitch)
  const approaches = pins.map(({ to }, i) => [
    { x: to.x, y: to.y },
    { x, y: to.y },
    { x: x + shift, y: to.y + shift },
    end.sites[i],
  ])
  const view = reserveRows(
    { ...end, approaches },
    placed.map((b) => b.plan),
    placed.flatMap((b) => b.request.connections),
  )
  if (!view) return false
  const plan = yield* freeEnd(view, true)
  if (!plan) return false
  placed.push({ request: side.input, plan })
  return true
}

export function* bypassCorner(args: Bypass): Generator<void, boolean> {
  const { cross, side, taps, boundary, placed } = args
  const { pitch, pins, input } = cross
  const span = (pins.length - 1) * pitch
  const base = Math.round(pins[0].to.y + 3 * pitch)
  const left = Math.min(
    ...placed.flatMap((p) =>
      p.request.connections.map((c) => c.pointsToConnect[1].x),
    ),
  )
  const start = Math.round((3 * side.pins[0].to.x + left) / (4 * pitch)) * pitch
  const landing = row(cross, "x", start, base + span, -pitch)
  if (!(yield* offsetFan(args, base + span + pitch))) return false
  const middle = meanPoint(landing.sites)
  const clearance = Math.ceil(span + pitch)
  const x = boundary - 2 * clearance
  const end = Math.round(Math.max(...pins.map((p) => p.from.y)))
  const spine = [
    middle,
    { x: x - 2 * clearance, y: middle.y },
    { x, y: middle.y + 2 * clearance },
    { x, y: end },
  ]
  const paths = pins.map((_, i) =>
    offsetPath(spine, span / 2 - i * pitch).reverse(),
  )
  const rowEnd = { placed, bank: cross }
  const back = yield* wireRowEnd({
    ...rowEnd,
    sites: landing.sites,
    side: "to",
    margin: 40 * pitch,
  })
  if (!back) return false
  const launch = yield* wireRowEnd({
    ...rowEnd,
    sites: paths.map((p) => p[0]),
    side: "from",
    margin: 90 * pitch,
    dense: false,
  })
  if (
    !launch ||
    !placeRow({ placed, row: { bank: cross, paths, launch }, landing: back })
  )
    return false
  if (!taps.length) return true
  const below = Math.round(
    Math.min(
      ...placed.flatMap((p) =>
        p.request.connections.map((c) => c.pointsToConnect[1].y),
      ),
    ),
  )
  const rows = taps.map((bank, i) =>
    row(bank, "y", below, x - clearance / 2 + i * clearance, pitch),
  )
  const group = withCopper(
    { ...input, connections: taps.flatMap((b) => b.input.connections) },
    placed,
  )
  const routes = yield* escapeRows({
    input: group,
    rows,
    margin: 80 * pitch,
    layout: "columns",
  })
  if (!routes) return false
  for (const route of routes) {
    const view = reserveRows(
      route,
      placed.map((b) => b.plan),
      placed.flatMap((b) => b.request.connections),
    )
    if (!view) return false
    const reserved = routes.filter((r) => r !== route).flatMap((r) => r.sites)
    const plan = yield* extendFieldRow({ ...view, reserved })
    if (!plan) return false
    placed.push({ request: route.bank.input, plan })
  }
  return true
}
