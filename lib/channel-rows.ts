import { row, type CornerRow, type RoutedRow } from "./corner-rows"
import type { BankContext } from "./find-via-rows"
import { distance } from "./geometry"
import { sharesPad } from "./opposed-leads"
import { bankViaClearance } from "./project-bus-bank"
import { turnClearance } from "./turned-bus-runs"
import type { Point } from "./types"

export interface PlannedRow extends CornerRow {
  approaches?: Point[][]
  bend?: boolean
}

export interface Channel {
  rows: PlannedRow[]
  side: keyof Point
  width: number
}

interface Frame {
  side: keyof Point
  along: keyof Point
  sx: number
  sy: number
  center: number
}

function channelPoint(
  [across, along]: [number, number],
  side: keyof Point,
): Point {
  if (side === "x") return { x: across, y: along }
  return { x: along, y: across }
}

// A trunk and a branch can share a pad without using the same drill.
// Turn the trunk inside the package at wire pitch. This keeps the entire
// outer pad edge clear for the branch vias.
export function throughChannel(
  frame: Frame,
  end: CornerRow,
): RoutedRow | undefined {
  const { bank, sites } = end
  const { side, along, sx, sy, center } = frame
  const spacing = bank.width + bankViaClearance(bank.input)
  const radius = (spacing * (sites.length - 1)) / 2
  const approaches = []
  for (const [i, { to }] of bank.pins.entries()) {
    const lane = center + sx * (i * spacing - radius)
    const edge = Math.sign(to[side] - center)
    const entry =
      center + edge * Math.max(radius, edge * (lane - center) + spacing)
    const bend = to[along] + sy * Math.abs(entry - lane)
    const finish = sites[i][along]
    if (edge * (to[side] - entry) <= 0 || sy * (finish - bend) <= spacing)
      return
    approaches.push([
      channelPoint([to[side], to[along]], side),
      channelPoint([entry, to[along]], side),
      channelPoint([lane, bend], side),
      channelPoint([lane, finish - sy * spacing], side),
      channelPoint([lane - sx * spacing, finish], side),
      sites[i],
    ])
  }
  return { ...end, approaches }
}

export function channelRows(
  trunk: BankContext,
  banks: BankContext[],
): Channel | undefined {
  const { pins, pitch } = trunk
  const head = pins[0].to
  const tail = pins.at(-1)!.to
  const side = head.x === tail.x ? "x" : "y"
  const along = side === "x" ? "y" : "x"
  const sy = Math.sign(tail[along] - head[along])
  if (!sy || pins.some((p) => p.to[side] !== head[side])) return
  const taps = banks.filter(
    (b) =>
      b !== trunk &&
      sharesPad(b, trunk) &&
      b.pins.every((p) => p.to[side] === head[side]),
  )
  if (taps.length < 2) return
  const opposite = banks.find(
    (b) =>
      b !== trunk &&
      b.pins.at(-1)!.to[along] === tail[along] &&
      b.pins[0].to[side] !== head[side] &&
      b.pins.every((p) => p.to[side] === b.pins[0].to[side]),
  )
  if (!opposite) return
  const other = opposite.pins[0].to
  const sx = Math.sign(head[side] - other[side])
  const turn = banks.find(
    (b) =>
      b.pins[0].to[side] === other[side] &&
      b.pins.at(-1)!.to[side] === head[side] &&
      b.pins.every((p) => sy * (p.to[along] - other[along]) < 0),
  )
  if (!turn) return
  const padPitch = distance(pins[0].to, pins[1].to)
  const center = (other[side] + head[side]) / 2
  const width = Math.abs(head[side] - other[side])
  const offset = Math.ceil(width / 2 + turnClearance(trunk))
  const outer = center + sx * offset
  const inner = center - sx * offset
  const end = row(
    trunk,
    side,
    inner - sx * 2 * padPitch,
    tail[along] + sy * padPitch,
    sy * pitch,
  )
  const inside = throughChannel({ side, along, sx, sy, center }, end)
  if (!inside) return
  const low = sy * Math.min(...turn.pins.map((p) => sy * p.to[along]))
  const rows: PlannedRow[] = [
    row(opposite, side, inner, other[along], sy * pitch),
    inside,
    row(turn, side, outer, low - sy * padPitch, -sy * pitch),
  ]
  for (const tap of taps) {
    const first = tap.pins[0].to[along]
    const sign = Math.sign(tap.pins.at(-1)!.to[along] - first)
    if (!sign) return
    const start = first + sign * padPitch
    rows.push({
      ...row(tap, side, outer, Math.round(start), sign * pitch),
      bend: sign === sy,
    })
  }
  return { side, rows, width }
}
