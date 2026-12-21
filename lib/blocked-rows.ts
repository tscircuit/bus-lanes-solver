import { type CornerRow, row } from "./corner-rows"
import type { BankContext } from "./find-via-rows"
import { distance } from "./geometry"
import { sharesPad } from "./opposed-leads"
import { bankViaClearance, padExit } from "./project-bus-bank"
import { turnClearance } from "./turned-bus-runs"

export type Approach =
  | "direct"
  | "turn"
  | "free"
  | "return"
  | "translate"
  | "wide"
  | "extended"

export interface EdgeLayout {
  rows: CornerRow[]
  layout: "dense" | "inward" | "corner" | "adjacent" | "opposed" | "inside"
  order: { row: CornerRow; approach: Approach }[]
}

// Two taps compete with a wrap and the adjoining rows for exits from
// both corners. Leave the inside of the package for the turning bank.
export function sideTaps(
  wrap: BankContext,
  banks: BankContext[],
  pending: BankContext[],
): EdgeLayout | undefined {
  const { pins, input, pitch, width } = wrap
  const a = pins[0].to
  const b = pins.at(-1)!.to
  const exit = padExit(input, { connection: pins[0].connection, terminal: a })
  if (!exit) return
  const along = exit.axis
  const side = along === "x" ? "y" : "x"
  const sy = Math.sign(a[along] - b[along])
  if (!sy) return
  const edge = pins.filter(
    (p) => p.to[along] !== a[along] && p.to[along] !== b[along],
  )
  const wall = edge[0]?.to[side]
  if (edge.length < 2 || edge.some((p) => p.to[side] !== wall)) return
  const sx = Math.sign(wall - a[side])
  if (!sx) return
  const tap = pending.find(
    (t) =>
      t !== wrap &&
      sharesPad(wrap, t) &&
      t.pins.every((p) => p.to[along] === b[along]),
  )
  if (!tap) return
  const across = banks.find(
    (t) =>
      t !== tap &&
      t !== wrap &&
      sharesPad(t, tap) &&
      t.pins.every((p) => p.to[along] === b[along]),
  )
  if (!across) return
  const far = wall - sx * Math.abs(a[along] - b[along])
  const opposite = banks.filter((t) =>
    t.pins.every((p) => Math.abs(p.to[side] - far) < 1e-6),
  )
  const remote = opposite.find((t) => pending.includes(t))
  const outside =
    remote && opposite.find((t) => t !== remote && sharesPad(remote, t))
  if (!outside || !remote) return
  if (new Set([wrap, across, outside, remote, tap]).size !== 5) return
  const gap = width + bankViaClearance(input)
  const snap = (n: number) => Math.round(n / gap) * gap
  const lead = turnClearance(wrap) + width
  const half = ((pins.length - 1) * pitch) / 2
  const main = row(
    wrap,
    side,
    wall + sx * lead,
    (a[along] + b[along]) / 2 + sy * half,
    -sy * pitch,
  )
  const inner = snap(across.pins[0].to[side] + sx * (pitch + width))
  const cross = row(
    across,
    side,
    inner,
    snap(b[along] + sy * (exit.reach + pitch)),
    sy * pitch,
  )
  const step = distance(outside.pins[0].to, outside.pins[1].to)
  if (step < pitch - 1e-6) return
  const branch = row(
    outside,
    side,
    inner + sx * gap,
    a[along] + sy * (lead + (outside.pins.length - 1) * pitch),
    sy * step,
  )
  const outer = row(
    remote,
    side,
    far - sx * lead,
    snap(remote.pins[0].to[along]),
    sy * (pitch + gap),
  )
  const end = row(
    tap,
    along,
    b[along] - sy * lead,
    snap(tap.pins[0].to[side] + sx * pitch),
    sx * 2 * pitch,
  )
  return {
    layout: "corner",
    rows: [main, cross, branch, outer, end],
    order: [
      { row: main, approach: "direct" },
      { row: cross, approach: "turn" },
      { row: end, approach: "free" },
      { row: branch, approach: "free" },
      { row: outer, approach: "return" },
    ],
  }
}

// Consecutive contacts at a corner and on the straight edge can leave
// on one shared drill line. Leave room for both inside bends.
export function adjacentRows(
  wrap: BankContext,
  straight: BankContext,
): EdgeLayout | undefined {
  const { pins, input, pitch, width } = wrap
  const { connection, to } = pins[0]
  const exit = padExit(input, { connection, terminal: to })
  if (!exit) return
  const along = exit.axis
  const side = along === "x" ? "y" : "x"
  const edge = straight.pins[0].to
  if (straight.pins.some((p) => p.to[along] !== to[along])) return
  if (distance(edge, to) > pitch + width) return
  const sx = Math.sign(edge[side] - to[side])
  const sy = Math.sign(to[along] - pins.at(-1)!.to[along])
  if (!sx || !sy) return
  const gap = bankViaClearance(input) + width
  const lead = exit.reach + (straight.pins.length + 1) * pitch
  const level = Math.round((to[along] + sy * lead) / gap) * gap
  const start = edge[side] - (sx * straight.pins.length * pitch) / 2
  const through = row(straight, along, level, start, sx * (pitch + gap))
  const offset = turnClearance(through.bank) + input.minViaPadDiameter!
  const fold = row(wrap, along, level, start - sx * offset, -sx * pitch)
  return {
    layout: "adjacent",
    rows: [fold, through],
    order: [
      { row: through, approach: "translate" },
      { row: fold, approach: "direct" },
    ],
  }
}
