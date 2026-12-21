import { columns } from "./adjacent-edges"
import { row, escapeRows } from "./corner-rows"
import { offsetPath } from "./coupled-pair-routing"
import type { BankContext } from "./find-via-rows"
import { distance } from "./geometry"
import type { PlacedBank } from "./nearby-banks"
import { sharesPad } from "./opposed-leads"
import { carriers, wireBank, withCopper } from "./reconnect-bank"
import { siteSearch, routeSites } from "./route-site-row"
import { turnClearance } from "./turned-bus-runs"
import type { Point, SimpleRouteJson } from "./types"

export function oppositeTaps({
  through,
  banks,
}: {
  through: BankContext
  banks: BankContext[]
}): BankContext[] | undefined {
  const first = banks.find(
    (b) => b !== through && sharesPad(b, through) && columns(b).length === 2,
  )
  if (!first) return
  const [low, high] = columns(first)
  const second = banks.find((b) => {
    if (b === first) return false
    const xs = columns(b)
    return (
      xs.length === 2 &&
      xs[0] === low &&
      xs[1] === high &&
      b.pins.every((p) => p.to.y === b.pins[0].to.y)
    )
  })
  if (!second) return
  return [first, second]
}

function* breakOut({
  input,
  first,
  second,
  sites,
  ends,
}: {
  input: SimpleRouteJson
  first: BankContext
  second: BankContext
  sites: Point[]
  ends: Point[]
}): Generator<void, Point[][] | undefined> {
  const pads = [...first.pins, ...second.pins].map((p) => p.from)
  const state = siteSearch({ input, pads, margin: 30 * first.pitch })
  if (!state) return
  return yield* routeSites({
    state,
    sites: [...sites, ...ends],
    expansions: 6_000_000,
    trial: {
      rotate: first.pins.length,
      localRefresh: true,
      heuristic: 1.3,
      dense: true,
      passes: 48,
      conflicts: Infinity,
    },
  })
}

function approaches({
  bank,
  old,
  side,
}: {
  bank: BankContext
  old: PlacedBank
  side: "from" | "to"
}): Point[][] | undefined {
  const paths: Point[][] = []
  for (const pin of bank.pins) {
    const trace = old.plan.escapes.find(
      (t) =>
        t.connection_name === pin.connection.name &&
        distance(t.route[0], pin[side]) < 1e-6,
    )
    if (!trace) return
    paths.push(trace.route.slice(0, -2))
  }
  return paths
}

// The two groups leave one dual-row connector in different directions.
// Allocate their exits together. At the other end the outer group shares
// pads with a third bank, so keep that bank's original drill row as well.
export function* pairedBreakout({
  input,
  placed,
  original,
  first,
  second,
  neighbor,
}: {
  input: SimpleRouteJson
  placed: PlacedBank[]
  original: PlacedBank[]
  first: BankContext
  second: BankContext
  neighbor: BankContext
}): Generator<void, PlacedBank[] | undefined> {
  const old = original.find((b) => b.request === neighbor.input)
  const anchor = placed.find((b) => b.request === first.input)
  if (!old || !anchor) return
  const keep = placed.filter((b) => b !== anchor)
  const { pins, pitch } = second
  const [low, high] = columns(first)
  const span = (pins.length - 1) * pitch
  const north = Math.max(
    ...keep.flatMap((b) =>
      b.plan.traces.flatMap((t) => t.route.map((p) => p.y)),
    ),
  )
  const head = Math.ceil(north + span)
  const tail = Math.ceil(
    north +
      (first.pins.length + pins.length) * pitch +
      2 * turnClearance(second),
  )
  const x = Math.round(Math.max(...pins.map((p) => p.to.x)) + span)
  const end = Math.round(low - 2 * (high - low))
  const turn = x + Math.ceil(span + pitch)
  if (end <= turn + tail - head || tail <= head) return
  const outer = row(second, "x", x, head, -pitch)
  const ends = row(second, "x", end, tail, -pitch).sites
  const paths = carriers(first, anchor.plan)
  const launch = yield* breakOut({
    input: withCopper(input, keep),
    first,
    second,
    sites: paths.map((p) => p[0]),
    ends,
  })
  if (!launch) return
  const landing = approaches({ bank: first, old: anchor, side: "to" })
  if (!landing) return
  const plan = wireBank({
    bank: first,
    input: withCopper(first.input, keep),
    paths,
    launch,
    landing,
  })
  if (!plan) return
  keep.push({ request: first.input, plan })
  const shared = {
    ...input,
    connections: [...second.input.connections, ...neighbor.input.connections],
  }
  const neighborPaths = carriers(neighbor, old.plan)
  const fan = yield* escapeRows({
    input: withCopper(shared, keep),
    rows: [
      outer,
      {
        bank: neighbor,
        sites: neighborPaths.map((path) => path.at(-1)!),
      },
    ],
    layout: "inward",
    margin: 40 * pitch,
  })
  if (!fan) return
  const middle = span / 2
  const spine = [
    { x, y: head - middle },
    { x: turn, y: head - middle },
    { x: turn + tail - head, y: tail - middle },
    { x: end, y: tail - middle },
  ]
  const extra = wireBank({
    input: withCopper(second.input, keep),
    bank: second,
    paths: pins.map((_, i) => offsetPath(spine, middle - i * pitch).reverse()),
    launch: launch.slice(first.pins.length),
    landing: fan[0].approaches,
  })
  if (!extra) return
  keep.push({ request: second.input, plan: extra })
  const opposite = approaches({ bank: neighbor, old, side: "from" })
  if (!opposite) return
  const other = wireBank({
    input: withCopper(neighbor.input, keep),
    bank: neighbor,
    paths: neighborPaths,
    launch: opposite,
    landing: fan[1].approaches,
  })
  if (!other) return
  return [...keep, { request: neighbor.input, plan: other }]
}
