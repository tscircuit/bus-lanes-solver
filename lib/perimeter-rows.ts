import { bankViaClearance, padExit } from "./project-bus-bank"
import { packageBank } from "./route-bus-bank"
import { row } from "./corner-rows"
import { type EndGroup, sharesPad } from "./opposed-leads"
import { turnClearance } from "./turned-bus-runs"
import type { SimpleRouteJson } from "./types"

// A bank turning onto an edge and a second one continuing past
// the other corner share a drill channel along the same edge.
export function perimeterRows(
  requests: SimpleRouteJson[],
): EndGroup | undefined {
  const banks = requests.map(packageBank).filter((b) => b !== undefined)
  for (const wrap of banks) {
    const { input, pins, pitch, width } = wrap
    const { connection, to } = pins[0]
    const exit = padExit(input, { connection, terminal: to })
    if (!exit) continue
    const side = exit.axis,
      along = side === "x" ? "y" : "x"
    const edge = pins.at(-1)!.to[along]
    const level = to[side]
    const sx = Math.sign(level - pins.at(-1)!.to[side])
    const sy = Math.sign(edge - to[along])
    if (
      !sx ||
      !sy ||
      pins.some((p) => p.to[side] !== level && p.to[along] !== edge)
    )
      continue
    const tap = banks.find(
      (b) =>
        b !== wrap &&
        b.pins.every((p) => p.to[side] === level) &&
        sharesPad(b, wrap),
    )
    const next = banks.find(
      (b) =>
        b !== wrap &&
        b.pins[0].to[along] === edge &&
        (pins.at(-1)!.to[side] - b.pins[0].to[side]) * sx > 0,
    )
    if (!tap || !next) continue
    const gap = width + bankViaClearance(input)
    const snap = (n: number, step = gap) => Math.round(n / step) * step
    const depth = Math.ceil(exit.reach / pitch) * pitch
    const end = snap(edge + sy * (exit.reach + turnClearance(wrap)))
    const head = snap(level + sx * depth, width)
    const base = row(wrap, along, end, head, -sx * pitch)
    const feed = row(
      next,
      along,
      end + sy * (pitch + width),
      base.sites.at(-1)![side] - sx * (pitch + width),
      -sx * pitch,
    )
    const spread = pitch + gap
    const mid = (tap.pins[0].to[along] + tap.pins.at(-1)!.to[along]) / 2
    const branch = row(
      tap,
      side,
      snap(level - 2 * sx * depth),
      snap(mid + (sy * spread * (tap.pins.length - 1)) / 2),
      -sy * spread,
    )
    return {
      rows: [base, branch, feed],
      primary: [base, branch],
      deferred: [feed],
    }
  }
}
