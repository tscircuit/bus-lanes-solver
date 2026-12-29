import type { BankContext } from "./find-via-rows"
import { bankViaClearance } from "./project-bus-bank"
import { snapToPitch, row } from "./corner-rows"
import { meanPoint, routeSites, siteSearch } from "./route-site-row"
import { wireRowEnd } from "./row-ends"
import { linkOffsets } from "./offset-corridor"
import type { PlacedBank } from "./nearby-banks"
import type { Point } from "./types"

// When a package has no room between neighboring leads, reserve one
// diagonal inside it and launch its other bus outside the footprint.
export function* diagonalTap(
  tap: BankContext,
  outside: BankContext,
): Generator<
  void,
  | { inner: Point[][]; outer: Point[][]; pitch: number; radius: number }
  | undefined
> {
  const { input, pins, width, pitch } = tap
  const pads = [...pins, ...outside.pins].map((p) => p.from)
  const xs = pads.map((p) => p.x),
    ys = pads.map((p) => p.y)
  const span = Math.max(...xs) - Math.min(...xs)
  if (Math.abs(span - (Math.max(...ys) - Math.min(...ys))) > 1e-6) return
  const center = {
    x: snapToPitch(Math.min(...xs) + span / 2, width),
    y: snapToPitch(Math.min(...ys) + span / 2, width),
  }
  const step = Math.min(
    ...pads.flatMap((a, i) =>
      pads.slice(i + 1).map((b) => Math.hypot(a.x - b.x, a.y - b.y)),
    ),
  )
  if (step < pitch || step > span / 2) return
  const mid = Math.floor((pins.length - 1) / 2)
  const inner = pins.map((_, i) => ({
    x: snapToPitch(center.x + (i - mid) * step, width),
    y: snapToPitch(center.y - (i - mid) * step, width),
  }))
  const stride = 3 * pitch
  const radius = (stride * (outside.pins.length - 1)) / 2
  const outer = row(
    outside,
    "x",
    snapToPitch(center.x + span / 2 + radius, width),
    center.y - radius,
    stride,
  )
  const state = siteSearch({ input, pads, margin: Math.ceil(span * 3) })
  if (!state) return
  const paths = yield* routeSites({
    state,
    sites: [...inner, ...outer.sites],
    trial: { passes: 40, dense: true, conflicts: Infinity },
    expansions: 120000,
  })
  if (!paths) return
  return {
    inner: paths.slice(0, pins.length),
    outer: paths.slice(pins.length),
    pitch: step * Math.SQRT2,
    radius,
  }
}

// Move the last bend along the straight portion of each escape so the
// opposite row has the same physical spacing as the diagonal.
export function spreadTap(
  approaches: Point[][],
  pitch: number,
): Point[][] | undefined {
  const start = approaches[0].at(-1)!
  const paths: Point[][] = []
  for (const [i, path] of approaches.entries()) {
    const previous = path.at(-3)
    if (!previous || previous.y !== path.at(-2)!.y) return
    const y = start.y + i * pitch
    const x = start.x + Math.abs(previous.y - y)
    if (x >= previous.x) return
    paths.push([...path.slice(0, -2), { x, y: previous.y }, { x: start.x, y }])
  }
  return paths
}

export function* linkOutside({
  placed,
  bank,
  launch,
  radius,
}: {
  placed: PlacedBank[]
  bank: BankContext
  launch: Point[][]
  radius: number
}): Generator<void, boolean> {
  const target = meanPoint(bank.pins.map((p) => p.to))
  const source = meanPoint(launch.map((p) => p.at(-1)!))
  const stride = (radius * 2) / (launch.length - 1)
  const gap = bank.width + bankViaClearance(bank.input)
  const unit = stride - gap
  const margin = Math.ceil(radius * 4 + 4 * bank.pitch)
  for (const run of [4, 3, 2, 1, 0]) {
    const x =
      unit *
      Math.round(
        (target.x + Math.sign(source.x - target.x) * run * radius) / unit,
      )
    const y =
      unit *
      Math.round(
        (target.y + Math.sign(source.y - target.y) * 1.5 * radius) / unit,
      )
    const sites = row(bank, "y", y, x - radius, stride).sites
    const landing = yield* wireRowEnd({
      placed,
      bank,
      sites,
      side: "to",
      margin,
    })
    if (!landing) continue
    if (
      yield* linkOffsets({
        placed,
        bank,
        launch,
        landing,
        unit: 2 * bank.pitch,
        reverse: false,
      })
    )
      return true
  }
  return false
}
