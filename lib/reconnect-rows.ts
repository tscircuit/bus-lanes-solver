import { escapeRows, type CornerRow } from "./corner-rows"
import type { BankContext } from "./find-via-rows"
import { distance } from "./geometry"
import type { PlacedBank } from "./nearby-banks"
import { carriers, withCopper, wireBank } from "./reconnect-bank"
import { placeRow, wireRowEnd, type WiredRow } from "./row-ends"
import type { Point, Trace } from "./types"

function ends({
  bank,
  previous,
  side,
}: {
  bank: BankContext
  previous: PlacedBank
  side: "from" | "to"
}): Point[][] {
  return bank.pins.map((pin) =>
    previous.plan.escapes
      .find(
        (t) =>
          t.connection_name === pin.connection.name &&
          distance(t.route[0], pin[side]) < 1e-6,
      )!
      .route.slice(0, -2)
      .map(({ x, y }) => ({ x, y })),
  )
}

// Shorten a horizontal entry to its last diagonal. Slide the bevel
// to keep the pad, the launch and every other turn in place.
function insetRow(placed: PlacedBank[], bank: BankContext): boolean {
  const index = placed.findIndex((b) => b.request === bank.input)
  if (index < 0) return false
  const previous = placed[index]
  const paths = carriers(bank, previous.plan)
  const landing = ends({ bank, previous, side: "to" })
  const edge = landing.at(-1)!
  if (
    landing.some(
      (p) => p.length !== 4 || p[0].x !== p[1].x || p[2].y !== p[3].y,
    )
  )
    return false
  const inset = edge[3].x - edge[0].x - bank.width
  const shift = inset - (edge[3].x - edge[2].x)
  if (inset <= 0 || shift <= 0) return false
  for (const p of paths) p.at(-1)!.x -= inset
  for (const p of landing) {
    p[3].x -= inset
    p[1].y -= shift
    p[2].x -= shift
  }
  const launch = ends({ bank, previous, side: "from" })
  const input = withCopper(
    bank.input,
    placed.filter((p) => p !== previous),
  )
  const plan = wireBank({ bank, paths, input, launch, landing })
  if (!plan) return false
  placed[index] = { request: bank.input, plan }
  return true
}

export function* straightRow({
  placed,
  end,
  x,
}: {
  placed: PlacedBank[]
  end: CornerRow
  x: number
}): Generator<void, WiredRow | undefined> {
  const { sites, bank } = end
  const paths = sites.map((site) => [{ ...site, x }, site])
  const launch = yield* wireRowEnd({
    placed,
    bank,
    sites: paths.map((p) => p[0]),
    side: "from",
    margin: 110 * bank.pitch,
  })
  if (!launch) return
  return { bank, paths, launch }
}

// During joint negotiation the opposite ends are fixed copper even
// though their carriers are temporarily out of the board.
export function* reconnectRows({
  placed,
  rows,
  margin,
  fixed = [],
}: {
  placed: PlacedBank[]
  rows: WiredRow[]
  margin: number
  fixed?: Trace[]
}): Generator<void, boolean> {
  const connections = rows.flatMap((r) => r.bank.input.connections)
  const input = withCopper({ ...rows[0].bank.input, connections }, placed)
  input.traces!.push(...fixed)
  const routes = yield* escapeRows({
    input,
    rows: rows.map(({ bank, paths }) => ({
      bank,
      sites: paths.map((p) => p.at(-1)!),
    })),
    margin,
    layout: "columns",
  })
  if (!routes) return false
  for (const [i, r] of routes.entries()) {
    if (!placeRow({ placed, row: rows[i], landing: r.approaches })) return false
  }
  return true
}

export function* reopenEnds({
  placed,
  banks,
  margin,
  primary,
}: {
  placed: PlacedBank[]
  banks: BankContext[]
  margin: number
  primary: BankContext
}): Generator<void, boolean> {
  const rows: WiredRow[] = []
  const fixed: Trace[] = []
  for (const bank of banks) {
    const index = placed.findIndex((b) => b.request === bank.input)
    if (index < 0) return false
    const [previous] = placed.splice(index, 1)
    const launch = ends({ bank, previous, side: "from" })
    const paths = carriers(bank, previous.plan)
    rows.push({ bank, launch, paths })
    for (const trace of previous.plan.escapes) {
      if (launch.some((p) => distance(p[0], trace.route[0]) < 1e-6))
        fixed.push({ ...trace, connection_name: undefined })
    }
  }
  if (!insetRow(placed, primary)) return false
  return yield* reconnectRows({ placed, rows, fixed, margin })
}
