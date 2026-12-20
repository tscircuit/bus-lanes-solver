import type { EdgeLayout } from "./blocked-rows"
import { row } from "./corner-rows"
import type { BankContext } from "./find-via-rows"
import { distance } from "./geometry"
import { ballLattice } from "./shared-landing-candidates"
import { turnClearance } from "./turned-bus-runs"

// A bank that fills successive ball rows needs a clear channel for its
// inside bend. Leave the half-pitch gaps at the balls for the shorter banks.
export function wrappedField(banks: BankContext[]): EdgeLayout | undefined {
  const [wide, ...others] = banks
  if (!wide || !others.length) return
  const { pins, width } = wide
  const [a, b] = pins.map((p) => p.to)
  const side = a.x === b.x ? "y" : "x"
  const along = side === "x" ? "y" : "x"
  const lattice = ballLattice(pins.map((p) => p.to))
  if (!lattice || lattice.pitch < wide.pitch) return
  const { pitch } = lattice
  const dx = Math.sign(b[side] - a[side])
  const dy = Math.sign(pins.at(-1)!.to[along] - a[along])
  if (!dy || !dx || Math.abs(distance(a, b) - pitch) > 1e-6) return
  const stride = pins.findIndex((p) => p.to[along] !== a[along])
  if (stride < 2 || pins.length <= 2 * stride) return
  for (const [i, { to }] of pins.entries()) {
    if (
      Math.abs(to[side] - a[side] - dx * pitch * (i % stride)) > 1e-6 ||
      Math.abs(to[along] - a[along] - dy * pitch * Math.floor(i / stride)) >
        1e-6
    )
      return
  }
  const clearance = pitch + turnClearance({ ...wide, pitch }) + width
  const trunk = row(
    wide,
    along,
    a[along] - dy * clearance,
    a[side] - (dx * pitch) / 2,
    dx * pitch,
  )
  const rows = [trunk]
  const turns = []
  const straight = []
  const runs = []
  for (const bank of others) {
    const [first, second] = bank.pins.map((p) => p.to)
    const step = second[side] - first[side]
    if (
      Math.abs(step) < bank.pitch ||
      bank.pins.some(
        ({ to }, i) =>
          to[along] !== first[along] ||
          Math.abs(to[side] - first[side] - step * i) > 1e-6,
      )
    )
      return
    const spaced = Math.abs(step) > pitch + 1e-6
    let level = first[along] + (dy * pitch) / 2
    let start = first[side] + (dx * pitch) / 2
    if (spaced) {
      level += dy * pitch
      start -= dx * pitch
    }
    const branch = row(bank, along, level, start, step)
    rows.push(branch)
    if (spaced) straight.push(branch)
    else if (step * dx > 0) turns.push(branch)
    else runs.push(branch)
  }
  return {
    rows,
    layout: "opposed",
    order: [
      { row: trunk, approach: "free" },
      ...turns.map((row) => ({ row, approach: "turn" as const })),
      ...straight.map((row) => ({ row, approach: "translate" as const })),
      ...runs.map((row) => ({ row, approach: "free" as const })),
    ],
  }
}
