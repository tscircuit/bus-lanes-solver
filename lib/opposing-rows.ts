import { row, type CornerRow } from "./corner-rows"
import type { BankContext } from "./find-via-rows"
import { padExit, bankViaClearance } from "./project-bus-bank"
import { meanPoint } from "./route-site-row"
import type { Point } from "./types"

type Axis = keyof Point

function straight(bank: BankContext, axis: Axis): boolean {
  const side = axis === "x" ? "y" : "x"
  const [first, second] = bank.pins
  const step = second.to[side] - first.to[side]
  return (
    Math.abs(Math.abs(step) - bank.pitch) < 1e-6 &&
    bank.pins.every(
      ({ to }, i) =>
        to[axis] === first.to[axis] &&
        Math.abs(to[side] - first.to[side] - i * step) < 1e-6,
    )
  )
}

// Walk from the outgoing edge around the package in pin order.
function perimeterAngle(
  bank: BankContext,
  {
    side,
    along,
    dx,
    dy,
    mid,
    centerLine,
  }: {
    side: Axis
    along: Axis
    dx: number
    dy: number
    mid: number
    centerLine: number
  },
): number {
  const center = meanPoint(bank.pins.map((p) => p.to))
  const x = dx * (center[side] - centerLine)
  const y = dy * (center[along] - mid)
  return (Math.atan2(y, x) + Math.PI * 1.5) % (2 * Math.PI)
}

export interface OpposingRows {
  anchor: BankContext
  side: Axis
  rows: CornerRow[]
  flanks: CornerRow[][]
  inner: CornerRow
  // Order the remaining surface escapes around the package perimeter.
  pending: BankContext[]
  outside: BankContext[]
}

function flankRows({
  bank,
  side,
  sign,
}: {
  bank: BankContext
  side: Axis
  sign: number
}): CornerRow[] {
  const { width, pins, pitch } = bank
  const along = side === "x" ? "y" : "x"
  const { to, connection } = pins[0]
  const exit = padExit(bank.input, { terminal: to, connection })
  if (exit?.axis !== side) return []
  const step = pins[1].to[along] - to[along]
  const span = (pins.length - 1) * pitch
  const lead = Math.ceil((exit.reach + pitch) / width) * width
  return [1, 1.25, 1.5, 1.75, 2].map((scale) =>
    row(bank, side, to[side] + sign * (lead + scale * span), to[along], step),
  )
}

// At two opposing edges, two adjacent banks may face a third traveling
// through their junction. Open a full-width slot for the returning bank
// on the surface, before either outgoing bank drops to the bottom.
export function opposingRows(banks: BankContext[]): OpposingRows | undefined {
  const [anchor, ...rest] = banks
  if (!anchor) return
  const { pitch, width, input } = anchor
  const { to, connection } = anchor.pins[0]
  const exit = padExit(input, { terminal: to, connection })
  if (!exit || !straight(anchor, exit.axis)) return
  const along = exit.axis
  const side = along === "x" ? "y" : "x"
  const dx = Math.sign(anchor.pins[1].to[side] - to[side])
  const back = rest.find(
    (b) =>
      straight(b, along) &&
      b.pins.at(-1)!.to[along] === to[along] &&
      Math.abs(to[side] - b.pins.at(-1)!.to[side] - dx * pitch) < 1e-6,
  )
  if (!back) return
  const dy = Math.sign(
    to[along] - meanPoint(back.pins.map((p) => p.from))[along],
  )
  const opposite = rest.filter(
    (b) =>
      straight(b, along) &&
      b.pins.every(
        (p) =>
          dy * (p.to[along] - to[along]) < 0 &&
          dy * (p.from[along] - to[along]) > 0,
      ),
  )
  const right = opposite.find(
    (b) => dx * (b.pins[1].to[side] - b.pins[0].to[side]) > 0,
  )
  if (!right) return
  const origin = right.pins[0].to
  const left = opposite.find(
    (b) =>
      b.pins[0].to[along] === origin[along] &&
      Math.abs(origin[side] - b.pins[0].to[side] - dx * pitch) < 1e-6,
  )
  if (!left) return
  const gap = width + bankViaClearance(input)
  const half = ((back.pins.length - 1) * pitch) / 2
  const middle = to[side] - (dx * pitch) / 2
  const start = middle - dx * half
  const a = start - dx * pitch
  const b = middle + dx * (half + pitch + gap)
  const shift = Math.max(
    Math.abs(a - left.pins[0].to[side]),
    Math.abs(b - origin[side]),
  )
  const lead = width * Math.ceil((shift + exit.reach + gap) / width - 1e-6)
  const line = origin[along] - dy * lead
  const inset = Math.abs(start - back.pins[0].to[side]) + exit.reach
  const innerLevel = to[along] - dy * width * Math.ceil(inset / width - 1e-6)
  const rows = [
    row(back, along, innerLevel, start, dx * pitch),
    row(right, along, line, b, dx * pitch),
    row(left, along, line, a, -dx * pitch),
  ]
  const flanks = rest.filter(
    (f) =>
      straight(f, side) &&
      f.pins.every(
        (p) =>
          dy * (to[along] - p.to[along]) > 0 &&
          dy * (p.to[along] - origin[along]) > 0,
      ),
  )
  const east = flanks.find((f) => dx * (f.pins[0].to[side] - origin[side]) > 0)
  const west = flanks.find((f) => dx * (f.pins[0].to[side] - a) < 0)
  if (!east || !west) return
  const edge = east.pins[0].to[side]
  const far = west.pins[0].to[side]
  const mid = (to[along] + origin[along]) / 2
  const cross = flanks.find(
    (f) =>
      f.pins[0].to[side] === edge &&
      dy * (f.pins[0].to[along] - mid) > 0 &&
      f.pins.every(
        (p) =>
          dx * (p.from[side] - edge) < 0 &&
          dy * (p.from[along] - to[along]) > 0,
      ),
  )
  if (!cross) return
  const depth =
    width * Math.ceil((exit.reach + cross.pins.length * pitch) / width - 1e-6)
  const inner = row(
    cross,
    side,
    edge - dx * depth,
    innerLevel + dy * gap,
    dy * pitch,
  )
  const moving = new Set([anchor, back, right, left, east, west, cross])
  const remaining = banks.filter((f) => !moving.has(f))
  const outer = remaining.filter((f) =>
    f.pins.every((p) => dx * (p.to[side] - edge) > 0),
  )
  const adjacent = remaining.filter(
    (f) => f.pins[0].to[side] === edge && dy * (f.pins[0].to[along] - mid) > 0,
  )
  const pending = remaining.filter(
    (f) => !outer.includes(f) && !adjacent.includes(f),
  )
  const order = {
    side,
    along,
    dx,
    dy,
    mid,
    centerLine: (edge + far) / 2,
  } as const
  pending.sort((a, b) => perimeterAngle(a, order) - perimeterAngle(b, order))
  return {
    anchor,
    side,
    rows,
    flanks: [
      flankRows({ bank: east, side, sign: dx }),
      flankRows({ bank: west, side, sign: -dx }),
    ],
    inner,
    pending: [...adjacent, ...pending],
    outside: outer,
  }
}
