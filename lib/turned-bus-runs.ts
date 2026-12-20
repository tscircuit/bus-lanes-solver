import type { BankContext } from "./find-via-rows"
import { distance } from "./geometry"
import { bankViaClearance } from "./project-bus-bank"
import { meanPoint } from "./route-site-row"
import type { Point } from "./types"
import type { OffsetRun } from "./extend-field-row"

export function turnClearance({
  pins,
  pitch,
  input,
  width,
}: BankContext): number {
  const radius = ((pins.length - 1) * pitch) / 2
  const run = radius * (Math.SQRT2 - 1) + width + bankViaClearance(input)
  return Math.ceil(run / width) * width
}

interface Turn {
  start: Point
  end: Point
  along: keyof Point
  head: number
  run: number
  tangent: number
}

// Travel away from the via row, turn 90 degrees with a chamfer, then
// translate the lane toward the connector. The inside lane must retain
// positive straight runs on both sides of each bend.
function* paths({
  start,
  end,
  along,
  head,
  run,
  tangent,
}: Turn): Generator<Point[]> {
  const across = along === "x" ? "y" : "x"
  const direction = Math.sign(end[across] - start[across])
  const first = { ...start, [along]: start[along] + head * run }
  const turn = {
    ...first,
    [along]: first[along] + head * 2 * tangent,
    [across]: first[across] + direction * 2 * tangent,
  }
  const delta = Math.abs(end[along] - turn[along])
  const free = Math.abs(end[across] - turn[across]) - delta - 3 * tangent
  if (free < 0 || delta < tangent) return
  for (const fraction of [0.1, 0.5, 0.9]) {
    const before = turn[across] + direction * (2 * tangent + free * fraction)
    yield [
      start,
      first,
      turn,
      { ...turn, [across]: before },
      { ...end, [across]: before + direction * delta },
      end,
    ]
  }
}

export function* turnedRuns({
  bank,
  sites,
  launch,
  outward,
}: {
  bank: BankContext
  sites: Point[]
  launch?: Point[][]
  outward?: boolean
}): Generator<OffsetRun> {
  const { pins, pitch, width } = bank
  const along = sites[0].x === sites[1].x ? "x" : "y"
  const across = along === "x" ? "y" : "x"
  const start = meanPoint(sites)
  const target = meanPoint(pins.map((p) => p.from))
  const direction = Math.sign(target[across] - start[across])
  const tangent = turnClearance(bank)
  const step = width + pitch
  const orientation = Math.sign(sites[1][across] - sites[0][across])
  const ends: { end: Point; launch?: Point[][] }[] = []
  if (launch)
    ends.push({ end: meanPoint(launch.map((l) => l.at(-1)!)), launch })
  const snap = (n: number) => +(Math.round(n / width) * width).toFixed(6)
  for (const depth of [10, 14, 18]) {
    for (const i of [0, 2, -2, 4, -4, 8, -8, 12, -12]) {
      const end = { ...target }
      end[along] = snap(target[along] + i * step)
      end[across] = snap(target[across] - direction * depth * pitch)
      ends.push({ end })
    }
  }
  for (const { end, launch } of ends) {
    for (const head of [-1, 1]) {
      if (outward && head * (start[along] - pins[0].to[along]) < 0) continue
      const sign = along === "x" ? head * orientation : -head * orientation
      for (let i = 0; i <= 6; i++) {
        const run = tangent + width + i * (pitch + 2 * width)
        const score = distance(end, target) + run / 2
        for (const path of paths({ start, end, along, head, run, tangent }))
          yield { path, sign, score, launch }
      }
    }
  }
}
