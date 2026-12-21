import { throughChannel } from "./channel-rows"
import { row, type CornerRow, type RoutedRow } from "./corner-rows"
import type { BankContext } from "./find-via-rows"
import { distance } from "./geometry"
import { sharesPad } from "./opposed-leads"
import { turnClearance } from "./turned-bus-runs"
import { bankViaClearance } from "./project-bus-bank"

export interface WrappedChannel {
  inside: RoutedRow
  outside: CornerRow
  branches: CornerRow[]
}

// A bank can start on the opposite edge of a package and wrap around
// its end. Keep the first pin on the inside of the turn, leaving the
// outside of each pad row free for the other branches.
export function wrappedChannel(
  trunk: BankContext,
  banks: BankContext[],
): WrappedChannel | undefined {
  const { pins, pitch, width, input } = trunk
  const head = pins[0].to,
    tail = pins.at(-1)!.to
  const sx = Math.sign(tail.x - head.x),
    sy = Math.sign(tail.y - head.y)
  if (
    !sx ||
    !sy ||
    pins[1].to.y !== head.y ||
    pins.slice(1).some((p) => p.to.x !== tail.x)
  )
    return
  const padPitch = distance(tail, pins.at(-2)!.to)
  if (!padPitch) return
  const far = banks.find(
    (b) => b.pins.every((p) => p.to.x === tail.x) && sharesPad(b, trunk),
  )
  if (!far) return
  const taps = banks
    .filter((b) => b.pins.every((p) => p.to.x === head.x))
    .sort((a, b) => sy * (a.pins[0].to.y - b.pins[0].to.y))
  const [lead, primary, ...rest] = taps
  if (!lead || !primary || !rest.length) return
  if (taps.slice(1).some((t, i) => !sharesPad(t, taps[i]))) return
  const center = (tail.x + head.x) / 2
  const half = Math.abs(tail.x - center)
  const gap = width + bankViaClearance(input)
  const clearance = turnClearance(trunk)
  const span = (pins.length - 1) * pitch
  const outer = center + sx * Math.ceil(half + clearance + pitch)
  const inner = center - sx * Math.ceil(half + span / 2 + clearance + 2 * pitch)
  const finish = tail.y + sy * (clearance + pitch)
  const inside = throughChannel(
    { side: "x", along: "y", center, sx, sy },
    row(trunk, "x", inner, finish, sy * pitch),
  )
  if (!inside) return
  const outside = row(
    far,
    "x",
    outer,
    far.pins[0].to.y + sy * padPitch,
    sy * pitch,
  )
  const edge = center - sx * Math.ceil(half + turnClearance(primary))
  const branches: CornerRow[] = []
  let next = primary.pins[0].to.y + sy * padPitch
  for (const bank of [primary, ...rest]) {
    branches.push(row(bank, "x", edge, next, sy * pitch))
    next += sy * (bank.pins.length * pitch + gap)
  }
  const high = branches.at(-1)!.sites.at(-1)!.y
  const turn = row(
    lead,
    "y",
    high - sy * gap,
    inner + sx * 2 * padPitch,
    sx * pitch,
  )
  return { inside, outside, branches: [turn, ...branches] }
}
