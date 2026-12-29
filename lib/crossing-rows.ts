import type { EdgeLayout } from "./blocked-rows"
import { row, type CornerRow } from "./corner-rows"
import type { BankContext } from "./find-via-rows"
import { distance } from "./geometry"
import { sharesPad } from "./opposed-leads"
import { turnClearance } from "./turned-bus-runs"
import type { Point } from "./types"

interface Edge {
  along: keyof Point
  side: keyof Point
  x: number
  y: number
  sx: number
  sy: number
  pitch: number
}

// Outside the bend, stack the straight banks with a gap for a turn
// between them. Reverse a row if the pad order reverses.
function straightRows({
  edge,
  banks,
  outside,
}: {
  edge: Edge
  banks: BankContext[]
  outside: number
}): CornerRow[] {
  const { side, sy, sx, y, pitch } = edge
  const span = banks.reduce((n, b) => n + b.pins.length * pitch, 0)
  let cursor = sy * Math.ceil(sy * y + span)
  const rows = []
  for (const bank of banks) {
    const step =
      Math.sign(bank.pins[1].to[side] - bank.pins[0].to[side]) * pitch
    const width = pitch * (bank.pins.length - 1)
    let first = cursor
    if (step * sx < 0) first -= sy * width
    rows.push(row(bank, side, outside, first, -sx * sy * step))
    cursor -= sy * (width + 3 * pitch)
  }
  return rows
}

function sideRows({
  edge,
  banks,
  limit,
}: {
  edge: Edge
  banks: BankContext[]
  limit: number
}): EdgeLayout | undefined {
  if (banks.length !== 2) return
  const { side, along, sy, sx, pitch } = edge
  const [near, far] = banks.sort(
    (a, b) => sy * (b.pins[0].to[along] - a.pins[0].to[along]),
  )
  const inner = limit - sx * near.pins.length * pitch
  const a = far.pins[0].to
  const step = Number(distance(a, far.pins[1].to).toFixed(6))
  if (step < pitch) return
  const cross = row(far, side, inner, a[along], -sy * step)
  const turn = row(near, along, near.pins[0].to[along], limit, -sx * pitch)
  return {
    layout: "dense",
    rows: [cross, turn],
    order: [
      { row: cross, approach: "free" },
      { row: turn, approach: "direct" },
    ],
  }
}

// The taps share pads with the straight banks. Escape on the inside
// and keep the outer lane of the longer span open at the turn.
function tapRows(edge: Edge, taps: BankContext[]): EdgeLayout | undefined {
  if (taps.length < 2) return
  const { side, sx, sy, pitch, y } = edge
  const width = taps.reduce((n, b) => n + b.pins.length * pitch, 0)
  const first = taps[0].pins[0].to[side]
  const level = first - sx * (2 * width + pitch)
  let start = Math.round(y + sy * turnClearance(taps[0]))
  const rows = []
  for (const tap of taps) {
    rows.push(row(tap, side, level, start, -sy * pitch))
    start -= sy * pitch * tap.pins.length
  }
  const order: EdgeLayout["order"] = rows
    .toReversed()
    .map((row) => ({ row, approach: "free" }))
  order.at(-1)!.approach = "extended"
  return { layout: "dense", rows, order }
}

export function crossingRows(
  banks: BankContext[],
  wrap: BankContext,
): EdgeLayout[] | undefined {
  const { pins, pitch } = wrap
  const [head, a, b] = pins.map((p) => p.to)
  if (!b) return
  const side = a.x === b.x ? "y" : "x"
  const along = side === "x" ? "y" : "x"
  const x = head[side],
    y = a[along]
  const sx = Math.sign(x - a[side]),
    sy = Math.sign(y - head[along])
  if (!sx || !sy || pins.slice(1).some((p) => p.to[along] !== y)) return
  const edge: Edge = { side, along, x, y, sx, sy, pitch }
  const others = banks.filter((b) => b !== wrap)
  const columns = others.filter((b) => b.pins.every((p) => p.to[side] === x))
  const back = columns.find(
    (b) => Math.abs(b.pins[0].to[along] - head[along]) < pitch + 1e-6,
  )
  if (!back) return
  const line = others
    .filter((b) => b.pins.every((p) => p.to[along] === y))
    .sort((a, b) => sx * (a.pins[0].to[side] - b.pins[0].to[side]))
  const mains = line.filter(
    (b) => Math.abs(distance(b.pins[0].to, b.pins[1].to) - pitch) < 1e-6,
  )
  const taps = line.filter(
    (b) => !mains.includes(b) && mains.some((m) => sharesPad(m, b)),
  )
  if (!mains.length || !taps.length) return
  const turn = turnClearance(back)
  const inner = Math.round(x + sx * 2 * turn)
  const first = inner + sx * Math.round(turn)
  const out = Math.round(head[along] - sy * 2 * (back.pins.length - 1) * pitch)
  const front = row(wrap, along, out, first, sx * pitch)
  const rear = row(back, side, inner, Math.round(head[along]), -sy * pitch)
  const outside =
    inner + sx * Math.round((pins.length + back.pins.length) * pitch + 2 * turn)
  const rows = [front, rear, ...straightRows({ edge, banks: mains, outside })]
  const lateral = sideRows({
    edge,
    banks: columns.filter((b) => b !== back),
    limit: first - sx * pitch,
  })
  const shared = tapRows(edge, taps)
  if (!lateral || !shared) return
  return [
    {
      layout: "dense",
      rows,
      order: rows.map((row) => ({
        row,
        approach: row === rear ? "turn" : "direct",
      })),
    },
    lateral,
    shared,
  ]
}
