import type { Setup, Point, Span, BallField, Cut, Pin } from "./model"

import { padKey, type PadArray } from "./pad-array"
import { packageBank } from "../route-bus-bank"
import { toP, uv, escapes, corners, external, stride } from "./cuts"
type GridOrigin = Pick<BallField, "x" | "y" | "pitch">
export function packPoint(p: Point, { x, y, pitch }: GridOrigin): number {
  return toP(
    1 + Math.round(((p.x - x) / pitch) * 2),
    1 + Math.round(((p.y - y) / pitch) * 2),
  )
}
export function unpackPoint(p: number, { x, y, pitch }: GridOrigin): Point {
  const [u, v] = uv(p)
  return { x: x + ((u - 1) * pitch) / 2, y: y + ((v - 1) * pitch) / 2 }
}
// A bridge can use two adjacent pads only if each pad explicitly
// identifies both connections as its own copper.
function canBridge({
  left,
  right,
  grid,
  pads,
}: {
  left: number
  right: number
  grid: BallField["grid"]
  pads: PadArray["pads"]
}): boolean {
  const a = grid.get(left)
  const b = grid.get(right)
  if (!a || !b) return false
  return [a, b].every(({ to }) => {
    const pad = pads.get(padKey(to))
    return (
      pad?.connectedTo.includes(a.connection.name) &&
      pad.connectedTo.includes(b.connection.name)
    )
  })
}

export function ballGrid(
  { input, requests }: Setup,
  array: PadArray,
): BallField | undefined {
  const { pads, x, y, pitch, width, height } = array
  const banks = requests
    .map((r) => packageBank(r))
    .filter((b) => b !== undefined)
  if (
    banks.length !== requests.length ||
    banks.some((bank) => bank.pins.length < 2)
  )
    return
  const pins = banks.flatMap((b) => b.pins)
  const originGrid = { x, y, pitch }
  const grid = new Map<number, (typeof pins)[number]>()
  for (const p of pins)
    if (pads.has(padKey(p.to))) grid.set(packPoint(p.to, originGrid), p)
  const interior = [...grid.keys()].filter(
    (p) => !external(p, { width, height }),
  )
  const bridges: number[][] = []
  const inside = new Set(interior)
  for (const p of interior.toSorted((a, b) => a - b)) {
    const q = bridges.at(-1)
    if (
      grid.has(p - 2) &&
      inside.has(p - 2) &&
      canBridge({ left: p - 2, right: p, grid, pads })
    ) {
      if (q?.at(-1) === p - 2) q.push(p)
      else bridges.push([p - 2, p])
    }
  }
  const banksInField = banks.filter((bank) =>
    bank.pins.every((p) => pads.has(padKey(p.to))),
  )
  if (
    banksInField.length < 3 ||
    interior.length < (width - 2) * (height - 2) * 0.7
  )
    return

  return {
    input,
    requests,
    x,
    y,
    width,
    height,
    pitch,
    grid,
    interior,
    bridges,
    banks: banksInField,
    // Express tracks in quarter pitches around the middle of the first row.
    origin: unpackPoint(toP(width, 1), originGrid),
    unit: pitch / 4,
    frame: {
      west: -(width + 1) * 2,
      east: (width + 1) * 2,
      north: height * 4,
      south: -4,
    },
  }
}

// A bank can only occupy a corridor if every interior drill is in a
// corner gap of its own pad. Stop at the first incompatible placement.
function span(
  { i, a, d, pads }: { i: number; a: number; d: number; pads: number[] },
  context: BallField,
): Span | undefined {
  const inside: number[][] = []
  for (const [j, pad] of pads.entries()) {
    const site = a + j * d
    if (external(site, context)) continue
    if (!corners.includes(site - pad)) return
    inside.push([pad, site])
  }
  if (inside.length >= 2) return { i, a, d, inside }
}

// For known through rows, the first site determines the entire column.
// Free rows instead slide in each direction around an adjacent pad.
function* placements(through: Pin[], context: BallField): Generator<Span[]> {
  if (through.length) {
    const rows: Span[] = []
    for (const { i, site } of through) {
      const pads = context.banks[i].pins.map((p) => packPoint(p.to, context))
      const a = toP(context.width + site[0] / 2, 1 + site[1] / 2)
      const row = span({ i, a, d: -2 * stride, pads }, context)
      if (!row) return
      rows.push(row)
    }
    yield rows
    return
  }

  for (const [i, bank] of context.banks.entries()) {
    const pads = bank.pins.map((p) => packPoint(p.to, context))
    for (const { a, d } of rowStarts(pads)) {
      const row = span({ i, a, d, pads }, context)
      if (row) yield [row]
    }
  }
}

function* rowStarts(pads: number[]): Generator<Pick<Span, "a" | "d">> {
  const seen = new Set<string>()
  for (const [j, pad] of pads.entries()) {
    for (const d of [2, -2, 2 * stride, -2 * stride]) {
      for (const corner of corners) {
        const a = pad + corner - d * j
        const key = `${a}:${d}`
        if (seen.has(key)) continue
        seen.add(key)
        yield { a, d }
      }
    }
  }
}

// Each electrically bridged group needs a single exit. A folded bank
// must use the central contact to leave a channel on either side.
function centerContact(pads: number[], width: number): number {
  if (pads.length % 2) return pads[Math.floor(pads.length / 2)]
  return pads.toSorted(
    (a, b) => Math.abs(uv(a)[0] - width) - Math.abs(uv(b)[0] - width),
  )[0]
}

export function* viable(
  context: BallField,
  through: Pin[] = [],
): Generator<Cut, void> {
  const { banks, interior, bridges, width, height } = context
  for (const rows of placements(through, context)) {
    const reserved = new Set(
      rows.flatMap((row) => row.inside.map(([, site]) => site)),
    )
    if (reserved.size !== rows.reduce((n, row) => n + row.inside.length, 0))
      continue

    // A pad shared with a second bank still needs its surface escape.
    const covered = new Set(
      rows.flatMap((row) => row.inside.map(([pad]) => pad)),
    )
    for (const [i, bank] of banks.entries()) {
      if (rows.some((row) => row.i === i)) continue
      for (const pin of bank.pins) covered.delete(packPoint(pin.to, context))
    }
    const signals = new Set(interior.filter((p) => !covered.has(p)))
    const aliases = bridges.filter((b) => b.every((p) => signals.has(p)))
    for (const bridge of aliases) for (const p of bridge) signals.delete(p)
    const contacts = [...signals].map((p) => [p])
    for (const bridge of aliases) {
      if (through.length) contacts.push(bridge)
      else contacts.push([centerContact(bridge, width)])
    }
    const field = { width, height, contacts, reserved, bridges: aliases }
    const paths = escapes(field)
    if (paths) yield { rows, field, paths }
  }
}
