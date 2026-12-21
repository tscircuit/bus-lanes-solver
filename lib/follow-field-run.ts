import { offsetPath } from "./coupled-pair-routing"
import type { OffsetRun } from "./extend-field-row"
import type { BankContext } from "./find-via-rows"
import { meanPoint } from "./route-site-row"
import type { Point, Trace } from "./types"

// The inner bank must follow the same bends until it clears the other
// via row. Only the free end may change length.
export function* followFieldRun({
  bank,
  sites,
  track,
}: {
  bank: BankContext
  sites: Point[]
  track: Trace
}): Generator<OffsetRun> {
  const { pitch, pins, width } = bank
  const ref = track.route.toReversed()
  const [first, second] = ref
  if (!second || sites.length < 2) return
  const along = Math.abs(first.x - second.x) < 1e-6 ? "y" : "x"
  const across = along === "x" ? "y" : "x"
  if (
    Math.abs(first[across] - second[across]) > 1e-6 ||
    Math.abs(sites[0][along] - sites[1][along]) > 1e-6
  )
    return
  const dir = Math.sign(second[along] - first[along])
  const normal = along === "x" ? dir : -dir
  const center = meanPoint(sites)
  const sign = normal * Math.sign(sites[1][across] - sites[0][across])
  const path = offsetPath(ref, normal * (center[across] - first[across]))
  const target = meanPoint(pins.map((p) => p.from))
  const end = path.at(-1)!
  const previous = path.at(-2)!
  if (
    Math.abs(previous[across] - end[across]) > 1e-6 ||
    dir * (path[1][along] - center[along]) <= 0 ||
    dir * (target[along] - center[along]) <= 0
  )
    return
  for (const step of [0, 2, -2, 4, -4, 8, -8]) {
    const run = Math.round((target[along] + step * pitch) / width) * width
    if (dir * (run - previous[along]) <= 0) continue
    yield {
      path: [center, ...path.slice(1, -1), { ...end, [along]: run }],
      sign,
      score: Math.abs(step),
    }
  }
}
