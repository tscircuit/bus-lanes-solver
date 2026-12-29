import type { CornerField } from "./corner-banks"
import type { BankContext } from "./find-via-rows"
import { distance, simplify } from "./geometry"
import { bankViaClearance } from "./project-bus-bank"
import { routeSites, siteSearch } from "./route-site-row"
import { turnClearance } from "./turned-bus-runs"
import type { ConnectionName, Point, SimpleRouteJson, Terminal } from "./types"

export interface CornerRow {
  bank: BankContext
  sites: Point[]
}
export interface RoutedRow extends CornerRow {
  approaches: Point[][]
}

export function snapToPitch(position: number, pitch: number): number {
  return Math.round(position / pitch) * pitch
}

export function row(
  bank: BankContext,
  axis: keyof Point,
  level: number,
  first: number,
  step: number,
): CornerRow {
  const sites = bank.pins.map((_, i) => {
    const p = { x: 0, y: 0 }
    p[axis] = +level.toFixed(6)
    p[axis === "x" ? "y" : "x"] = +(first + i * step).toFixed(6)
    return p
  })
  return { bank: { ...bank, pitch: Math.abs(step) }, sites }
}

// Put the wrapping banks on adjacent sides. A second tap from the same
// edge uses the midpoint between drills, leaving one trace of space.
export function cornerRows(field: CornerField): CornerRow[] | undefined {
  const { cross, through: t, side, along, high, low, reach, taps } = field
  const sx = Math.sign(high[side] - low[side]),
    sy = Math.sign(high[along] - low[along])
  const { pitch, width } = cross
  const gap = width + bankViaClearance(cross.input)
  const snap = (n: number, unit = gap) =>
    +(Math.round(n / unit) * unit).toFixed(6)
  const through = { ...t, pitch: pitch + gap }
  const edge = through.pins.filter((p) => p.to[along] === high[along])
  if (!edge.length) return
  const shared = through.pins.filter((p) => p.to[side] === high[side])
  if (!shared.length) return
  const firstShared = Math.min(...shared.map((p) => sy * p.to[along]))
  const last = snap(firstShared) * sy
  const span = (cross.pins.length - 1) * pitch
  const outside = snap(low[side] - sx * (reach + 3 * through.pitch))
  const start = snap(edge[0].to[side] - sx * 2 * through.pitch)
  const level = snap(high[along] + sy * (reach + turnClearance(through)))
  const rows = [
    row(cross, side, outside, last - sy * span, sy * pitch),
    row(through, along, level, start, sx * through.pitch),
  ]
  let turn = level + sy * span
  let branch = snap(high[side] + sx * Math.ceil((2 * reach) / pitch) * pitch)
  for (const bank of taps) {
    const [a, b] = bank.pins.map((p) => p.to)
    const step = distance(a, b)
    if (a[along] === high[along] && b[along] === high[along]) {
      const index = through.pins.findIndex(
        (p) => p.to.pcb_port_id === a.pcb_port_id,
      )
      const stride =
        through.pins.findIndex((p) => p.to.pcb_port_id === b.pcb_port_id) -
        index
      const first = start + sx * (index + 0.5) * through.pitch
      const tap = row(bank, along, turn, first, sx * stride * through.pitch)
      rows.push(tap)
      turn +=
        sy *
        (distance(tap.sites[0], tap.sites.at(-1)!) +
          3 * turnClearance(tap.bank))
    } else if (a[side] === low[side]) {
      rows.push(
        row(bank, side, outside + sx * pitch, last + sy * step, sy * step),
      )
    } else {
      rows.push(
        row(bank, side, branch, snap(a[along], width), b[along] - a[along]),
      )
      branch += sx * snap(2 * reach)
    }
  }
  if (rows.some((r) => r.bank.pitch + 1e-6 < pitch)) return
  return rows
}

// Insert an empty strip through the fan without changing terminal positions.
// Split any segment crossing the cut so all original diagonals stay at 45°.
export function widen(
  path: Point[],
  axis: keyof Point,
  cut: number,
  shift: number,
): Point[] {
  const points: Point[] = []
  const across = axis === "x" ? "y" : "x"
  for (const [i, p] of path.entries()) {
    const prev = path[i - 1]
    const move = (p[axis] - cut) * shift > 0
    if (prev && move !== (prev[axis] - cut) * shift > 0) {
      const mid = { ...prev }
      mid[axis] = cut
      mid[across] +=
        ((p[across] - prev[across]) * (cut - prev[axis])) /
        (p[axis] - prev[axis])
      const slide = { ...mid, [axis]: cut + shift }
      if (move) points.push(mid, slide)
      else points.push(slide, mid)
    }
    if (move) points.push({ ...p, [axis]: p[axis] + shift })
    else points.push(p)
  }
  return simplify(points)
}

export function* escapeCorner(
  input: SimpleRouteJson,
  field: CornerField,
): Generator<void, RoutedRow[] | undefined> {
  const rows = cornerRows(field)
  if (!rows) return
  const { side, high, low } = field
  const sign = Math.sign(high[side] - low[side])
  const end = rows[1].sites.at(-1)!
  const cut = end[side] + (sign * rows[1].bank.pitch) / 2
  const shift = sign * turnClearance(rows[1].bank)
  const paths = yield* escapeRows({
    input,
    rows,
    margin: 30 * rows[1].bank.pitch,
  })
  if (!paths) return
  return expandRows(paths, side, cut, shift)
}

export function expandRows(
  rows: RoutedRow[],
  axis: keyof Point,
  cut: number,
  shift: number,
): RoutedRow[] | undefined {
  const out: RoutedRow[] = []
  for (const row of rows) {
    if (row.bank.pins.some(({ to }) => (to[axis] - cut) * shift >= 0)) return
    const approaches = row.approaches.map((path) =>
      widen(path, axis, cut, shift),
    )
    const sites = approaches.map((p) => p.at(-1)!)
    if (
      sites.some(
        (p, i) =>
          i > 0 && Math.abs(distance(p, sites[i - 1]) - row.bank.pitch) > 1e-6,
      )
    )
      return
    out.push({ bank: row.bank, sites, approaches })
  }
  return out
}

type Layout =
  | "corner"
  | "opposed"
  | "perimeter"
  | "columns"
  | "adjacent"
  | "inside"
  | "dense"
  | "shared"
  | "tap"
  | "inward"

// Work inward on opposed edges. At shared corners search out from the
// drills and leave already clear approaches alone during a local retry.
const surfaceOrder = {
  tap: { dense: true, heuristic: 1.25, localRefresh: true },
  dense: { dense: true },
  shared: { dense: true, avoidSiblingDrills: true },
  inward: { dense: true },
  inside: { heuristic: 1.05, localRefresh: true },
  corner: { heuristic: 1.05, localRefresh: true },
  perimeter: { heuristic: 1.16, localRefresh: true },
  opposed: { rotate: 1 },
  columns: { rotate: 2, heuristic: 1.32 },
  adjacent: { rotate: 1 },
}

export function* escapeRows({
  input,
  rows,
  margin,
  layout = "corner",
}: {
  input: SimpleRouteJson
  rows: CornerRow[]
  margin: number
  layout?: Layout
}): Generator<void, RoutedRow[] | undefined> {
  const pads: Terminal[] = []
  const padIndices: number[] = []
  const owners = new Map<ConnectionName, number>()
  for (const { bank } of rows)
    for (const { to, connection } of bank.pins) {
      let i = pads.findIndex(
        (p) => p.pcb_port_id === to.pcb_port_id && distance(p, to) < 1e-6,
      )
      if (i < 0) i = pads.push(to) - 1
      padIndices.push(i)
      owners.set(connection.name, i + 1)
    }
  const state = siteSearch({ input, pads, margin, owners })
  if (!state) return
  const paths = yield* routeSites({
    state,
    sites: rows.flatMap((r) => r.sites),
    padIndices,
    fromPads:
      layout === "columns" ||
      layout === "opposed" ||
      layout === "inside" ||
      layout === "dense" ||
      layout === "tap" ||
      layout === "shared",
    trial: { conflicts: Infinity, passes: 210, ...surfaceOrder[layout] },
    expansions: 25_200_000,
  })
  if (!paths) return
  let offset = 0
  return rows.map(({ bank, sites }) => {
    const approaches = paths.slice(offset, offset + sites.length)
    offset += sites.length
    return { bank, sites: approaches.map((p) => p.at(-1)!), approaches }
  })
}
