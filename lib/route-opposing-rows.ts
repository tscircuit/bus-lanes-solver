import { escapeRows, type CornerRow, type RoutedRow } from "./corner-rows"
import { distance } from "./geometry"
import type { PlacedBank } from "./nearby-banks"
import { opposingRows } from "./opposing-rows"
import { viaRow } from "./relocate-bus-row"
import { packageBank } from "./route-bus-bank"
import { joinRows } from "./route-facing-rows"
import { freeEnd, withCopper } from "./route-package-rows"
import type { SimpleRouteJson } from "./types"

interface Packing {
  input: SimpleRouteJson
  placed: PlacedBank[]
  previous: PlacedBank[]
}

function* joinPrevious(
  row: RoutedRow,
  previous: PlacedBank,
): Generator<void, PlacedBank["plan"] | undefined> {
  const paths = []
  for (const { connection, from } of row.bank.pins) {
    const escape = previous.plan.escapes.find(
      (t) =>
        t.connection_name === connection.name &&
        distance(t.route[0], from) < 1e-6,
    )
    if (!escape) return
    paths.push(escape.route.slice(0, -2))
  }
  const launch = viaRow(paths)
  return yield* joinRows({
    bank: row.bank,
    launch,
    landing: viaRow(row.approaches),
  })
}

function* appendRows({
  packing,
  rows,
  free,
}: {
  packing: Packing
  rows: CornerRow[]
  free?: CornerRow
}): Generator<void, boolean> {
  const { placed, input, previous } = packing
  const traces = placed.flatMap((p) => [...p.plan.traces, ...p.plan.escapes])
  const routed = yield* escapeRows({
    rows,
    layout: "dense",
    margin: 40 * rows[0].bank.pitch,
    input: { ...input, traces },
  })
  if (!routed) return false
  for (const [i, r] of routed.entries()) {
    const request = r.bank.input
    const view = withCopper(
      r,
      placed.map((p) => p.plan),
      placed.flatMap((p) => p.request.connections),
    )
    if (!view) return false
    const earlier = previous.find((p) => p.request === request)
    let plan: PlacedBank["plan"] | undefined
    if (rows[i] === free) plan = yield* freeEnd(view, true)
    else if (earlier) plan = yield* joinPrevious(view, earlier)
    if (!plan) return false
    placed.push({ plan, request })
  }
  return true
}

function* fitFlank(
  packing: Packing,
  options: CornerRow[],
): Generator<void, boolean> {
  for (const option of options) {
    if (yield* appendRows({ packing, rows: [option] })) return true
  }
  return false
}

export function* routeOpposingRows({
  input,
  requests,
  previous,
}: {
  input: SimpleRouteJson
  requests: SimpleRouteJson[]
  previous: PlacedBank[]
}): Generator<
  void,
  { placed: PlacedBank[]; pending: SimpleRouteJson[] } | undefined
> {
  const banks = []
  for (const request of requests) {
    const bank = packageBank(request)
    if (!bank) return
    banks.push(bank)
  }
  const split = opposingRows(banks)
  if (!split) return
  const { anchor, rows, inner, flanks, outside, pending } = split
  const first = previous.find((p) => p.request === anchor.input)
  if (!first) return
  const placed = [first]
  for (const bank of outside) {
    const old = previous.find((p) => p.request === bank.input)
    if (!old) continue
    const axis = split.side
    const side = anchor.pins[0].to[axis]
    if (bank.pins.every((p) => (p.from[axis] - side) * (p.to[axis] - side) > 0))
      placed.push(old)
  }
  const packing = { input, previous, placed }
  if (!(yield* appendRows({ packing, rows, free: rows[0] }))) return
  for (const options of flanks) if (!(yield* fitFlank(packing, options))) return
  if (!(yield* appendRows({ packing, rows: [inner], free: inner }))) return
  const remaining = [...pending, ...outside]
    .map((b) => b.input)
    .filter((r) => !placed.some((p) => p.request === r))
  return { placed, pending: remaining }
}
