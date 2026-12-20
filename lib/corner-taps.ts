import type { EdgeLayout } from "./blocked-rows"
import { row, snapToPitch } from "./corner-rows"
import type { BankContext } from "./find-via-rows"
import { distance } from "./geometry"
import { sharesPad } from "./opposed-leads"
import { bankViaClearance, padExit } from "./project-bus-bank"
import { turnClearance } from "./turned-bus-runs"

// Taps along a wrapping bank leave from opposite sides of the package.
// Reserve the inside corner for the tap that wraps around it as well.
export function cornerTaps(
  wrap: BankContext,
  banks: BankContext[],
): EdgeLayout | undefined {
  const { pins, input, pitch, width } = wrap
  const { to: a, connection } = pins[0]
  const exit = padExit(input, { terminal: a, connection })
  if (!exit) return
  const side = exit.axis
  const along = side === "x" ? "y" : "x"
  const tail = pins.at(-1)!.to
  const sx = Math.sign(a[side] - tail[side])
  const sy = Math.sign(tail[along] - a[along])
  if (
    !sx ||
    !sy ||
    pins.some(({ to }) => to[side] !== a[side] && to[along] !== tail[along])
  )
    return
  const step = distance(a, pins[1].to)
  if (step < pitch || pins[1].to[side] !== a[side]) return
  const taps = banks.filter((b) => b !== wrap && sharesPad(wrap, b))
  const edge = taps.filter((b) =>
    b.pins.every((p) => p.to[along] === tail[along]),
  )
  const inner = taps.find((b) => !edge.includes(b))
  if (!inner || edge.length !== 2) return
  const cross = edge.find(
    (b) => sx * (b.pins[1].to[side] - b.pins[0].to[side]) > 0,
  )
  const near = edge.find((b) => b !== cross)
  if (!near || !cross) return
  const parallel = banks.filter((b) =>
    b.pins.every(
      (p) =>
        p.to[side] === b.pins[0].to[side] && sx * (tail[side] - p.to[side]) > 0,
    ),
  )
  const outside = parallel.find((b) =>
    parallel.some((c) => c !== b && sharesPad(b, c)),
  )
  const branch =
    outside && parallel.find((b) => b !== outside && sharesPad(b, outside))
  if (!outside || !branch) return
  if (new Set([wrap, inner, near, cross, outside, branch]).size !== 6) return
  const gap = width + bankViaClearance(input)
  const turn = turnClearance({ ...wrap, pitch: step })
  const trunk = row(
    wrap,
    along,
    snapToPitch(tail[along] + sy * turn, gap),
    snapToPitch(a[side] + sx * 2 * pitch, width),
    -sx * step,
  )
  const inset = 3 * pitch
  const corner = row(
    inner,
    side,
    snapToPitch(a[side] - sx * inset, gap),
    snapToPitch(tail[along] - sy * 2 * step, gap),
    -sy * pitch,
  )
  const first = outside.pins[0].to
  const across = row(
    outside,
    side,
    snapToPitch(first[side] + sx * inset, gap),
    snapToPitch(first[along] - sy * 2 * step, gap),
    -sy * pitch,
  )
  const flank = snapToPitch(tail[side] - sx * turn, gap)
  const long = row(
    cross,
    side,
    flank - sx * cross.pins.length * step,
    snapToPitch(tail[along] - sy * step, gap),
    -sy * step,
  )
  const short = row(
    near,
    along,
    snapToPitch(first[along], gap),
    flank,
    -sx * step,
  )
  const [firstTap, secondTap] = branch.pins
  const stride = distance(firstTap.to, secondTap.to)
  if (stride < pitch) return
  const tap = row(
    branch,
    side,
    flank - sx * (near.pins.length - 1) * step,
    snapToPitch(firstTap.to[along], gap),
    -sy * stride,
  )
  return {
    rows: [trunk, corner, long, short, tap, across],
    layout: "inside",
    order: [
      { row: trunk, approach: "free" },
      { row: corner, approach: "free" },
      { row: across, approach: "turn" },
      { row: tap, approach: "turn" },
      { row: short, approach: "free" },
      { row: long, approach: "wide" },
    ],
  }
}
