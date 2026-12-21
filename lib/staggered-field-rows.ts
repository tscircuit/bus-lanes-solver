import type { BankContext } from "./find-via-rows"
import { meanPoint } from "./route-site-row"
import type { Point } from "./types"

type Axis = keyof Point

function rowDirection(pads: Point[], across: Axis): number {
  if (pads.length < 2) return 0
  const along = across === "x" ? "y" : "x"
  if (pads.some((p) => Math.abs(p[along] - pads[0][along]) > 1e-6)) return 0
  const sign = Math.sign(pads[1][across] - pads[0][across])
  if (
    pads.some((p, i) => i > 0 && sign * (p[across] - pads[i - 1][across]) <= 0)
  )
    return 0
  return sign
}

// When a bank wraps onto a second row of balls, its escape row can span
// the entire package. Put the neighboring branches halfway between its
// tracks so they can leave the field without crossing the wider bank.
export function* staggeredFieldRows(
  banks: BankContext[],
): Generator<Point[][]> {
  const [wide, ...branches] = banks
  const { pitch } = wide
  if (branches.length < 2) return
  const pads = wide.pins.map((p) => p.to)
  const taps = branches.map((b) => b.pins.map((p) => p.to))
  for (const across of ["x", "y"] as const) {
    const along = across === "x" ? "y" : "x"
    const steps = taps.map((t) => rowDirection(t, across))
    if (steps.includes(0)) continue
    const dir = Math.sign(
      meanPoint(wide.pins.map((p) => p.from))[along] - meanPoint(pads)[along],
    )
    if (!dir) continue
    const outer = Math.min(...pads.map((p) => dir * p[along]))
    const inner = Math.max(...pads.map((p) => dir * p[along]))
    if (inner - outer < pitch - 1e-6) continue
    if (
      taps.some(
        ([p]) => dir * p[along] > outer + 1e-6 && dir * p[along] < inner - 1e-6,
      )
    )
      continue
    const split = taps.map(([p]) => dir * p[along] >= inner - 1e-6)
    if (!split.includes(true) || !split.includes(false)) continue
    const edge = pads.findIndex(
      (p, i) => i > 0 && Math.abs(p[along] - pads[i - 1][along]) < 1e-6,
    )
    if (edge < 1) continue
    const step = Math.sign(pads[edge][across] - pads[edge - 1][across])
    const index = edge - 1
    const firstSite = pads[index][across] + (step * pitch) / 2
    const start = firstSite - step * index * pitch
    const center = start + step * Math.floor(pads.length / 2) * pitch
    const row = (
      points: Point[],
      first: number,
      depth: number,
      sign: number,
    ): Point[] =>
      points.map((_, i) => {
        const a = +(first + i * sign * pitch).toFixed(6)
        const b = +(depth * dir).toFixed(6)
        return across === "x" ? { x: a, y: b } : { x: b, y: a }
      })
    const main = row(pads, start, outer + pitch / 2, step)
    for (const inset of [0.5, 1.5]) {
      for (let depth = 2; depth <= 10; depth += 2) {
        const rows = taps.map((t, i) => {
          if (!split[i]) return row(t, center, outer - pitch * inset, steps[i])
          return row(
            t,
            center + (steps[i] * pitch) / 2,
            dir * t[0][along] + (depth + 0.5) * pitch,
            steps[i],
          )
        })
        yield [main, ...rows]
      }
    }
  }
}
