import { followFieldRun } from "./follow-field-run"
import { turnedRuns } from "./turned-bus-runs"
import { assembleBank } from "./assemble-bank"
import { offsetPath } from "./coupled-pair-routing"
import { findViaRows, type BankContext } from "./find-via-rows"
import { distance, length } from "./geometry"
import { routedPathIsSelfClear } from "./length-tuning"
import { bankViaClearance } from "./project-bus-bank"
import type { ViaRow } from "./project-via-rows"
import { directPaths, rankCorridors } from "./route-bus-bank"
import { meanPoint, routeSites, siteSearch } from "./route-site-row"
import type { Point, Trace } from "./types"
import type { RepairedBusDogbones } from "./repair-bus-dogbones"
import { VectorScene } from "./vector-scene"

export interface OffsetRun {
  launch?: Point[][]
  path: Point[]
  sign: number
  score: number
}

export function headingOf(sites: Point[]): number {
  const [a, b] = sites
  const angle = Math.atan2(b.y - a.y, b.x - a.x)
  return (Math.round((angle * 4) / Math.PI) + 6) % 8
}

// Translate the entire bank with one common diagonal between two parallel
// runs. The turn must leave positive straight lengths on the inside lane.
export function* translatedRuns({
  bank,
  sites,
  unit = Math.round(bank.pitch / bank.width + 2) * bank.width,
}: {
  bank: BankContext
  sites: Point[]
  unit?: number
}): Generator<OffsetRun> {
  const { pins, pitch, width } = bank
  const center = meanPoint(sites)
  const target = meanPoint(pins.map((p) => p.from))
  const dx = Math.sign(sites[1].x - sites[0].x),
    dy = Math.sign(sites[1].y - sites[0].y)
  const projection = (target.x - center.x) * dy - (target.y - center.y) * dx
  const sign = Math.sign(projection)
  if (!sign) return
  const forward = { x: sign * dy, y: -sign * dx }
  const tangent = (pitch * (pins.length - 1) * (Math.SQRT2 - 1)) / 2
  const stub = Math.ceil((tangent + width) / unit)
  const maxRun = Math.min(96, Math.ceil(Math.abs(projection) / unit) + 4)
  const minRun = Math.min(
    distance(center, target) / 3,
    24 * (bank.input.minViaPadDiameter! + bankViaClearance(bank.input)),
  )
  for (let run = Math.ceil(minRun / unit); run <= maxRun; run++) {
    const base = {
      x: center.x + run * unit * forward.x,
      y: center.y + run * unit * forward.y,
    }
    for (let offset = -run + 2 * stub; offset <= run - 2 * stub; offset++) {
      const end = {
        x: base.x + dx * offset * unit,
        y: base.y + dy * offset * unit,
      }
      const gap = distance(end, target)
      if (gap > Math.min(32 * unit, Math.abs(projection) * 0.8 + 3 * unit))
        continue
      let sum = 0,
        worst = 0
      for (let i = 0; i < pins.length; i++) {
        const side = (i - (pins.length - 1) / 2) * pitch
        const d = distance(pins[i].from, {
          x: end.x + dx * side,
          y: end.y + dy * side,
        })
        sum += d
        worst = Math.max(worst, d)
      }
      const score = sum / pins.length + worst / 4
      if (!offset) {
        yield { path: [center, end], sign, score: score + (run * unit) / 2 }
        continue
      }
      const straight = run - Math.abs(offset)
      for (let start = stub; start <= straight - stub; start++) {
        const first = {
          x: center.x + start * unit * forward.x,
          y: center.y + start * unit * forward.y,
        }
        const last = {
          x: end.x - (straight - start) * unit * forward.x,
          y: end.y - (straight - start) * unit * forward.y,
        }
        const path = [center, first, last, end]
        yield { path, sign, score: score + length(path) / 2 + unit / 2 }
      }
    }
  }
}

interface FieldEnd {
  bank: BankContext
  sites: Point[]
  approaches: Point[][]
  track?: Trace
  outward?: boolean
  bend?: boolean
  runs?: Generator<OffsetRun>
  launch?: Point[][]
  reserved: Point[]
}
export function* extendFieldRow({
  bank,
  sites,
  approaches,
  reserved,
  track,
  bend,
  outward,
  launch,
  runs,
}: FieldEnd): Generator<void, RepairedBusDogbones | undefined> {
  const { input, pitch, pins, width } = bank
  const scene = new VectorScene(
    input,
    { name: "", pointsToConnect: [{ ...pins[0].from, layer: "bottom" }] },
    width,
    [
      ...bank.copper,
      ...reserved.map((p) => ({
        a: p,
        b: p,
        radius: input.minViaPadDiameter! / 2,
        layer: "bottom",
        owners: [],
      })),
    ],
  )
  if (runs) {
    const plan = yield* connectRuns({
      bank,
      approaches,
      scene,
      runs,
      limit: 32,
    })
    if (plan) return plan
  }
  if (track) {
    const runs = followFieldRun({ bank, sites, track })
    const plan = yield* connectRuns({ bank, approaches, scene, runs, limit: 6 })
    if (plan) return plan
  }
  if (bend) {
    const runs = turnedRuns({ bank, sites, launch, outward })
    const plan = yield* connectRuns({ bank, approaches, scene, runs, limit: 6 })
    if (plan) return plan
  }
  const landing: ViaRow = {
    center: meanPoint(sites),
    heading: headingOf(sites),
    length: 0,
    straight: false,
    paths: approaches,
  }
  const launches = yield* findViaRows(
    {
      side: "from",
      shifts: [0, -pitch, pitch, -2 * pitch, 2 * pitch],
      extensions: [0, pitch, 2 * pitch, 4 * pitch],
    },
    bank,
  )
  const radius = (pitch * (pins.length - 1)) / 2
  const paths = directPaths(
    { launches, landings: [landing], radius, allowReturn: true },
    width + bankViaClearance(input),
  )
  const candidates = yield* rankCorridors(
    { paths, scene, preferFacing: false, sites: [] },
    bank,
  )
  for (const { lanes } of candidates) {
    const plan = assembleBank({ input, bank: lanes, surface: "top" })
    if (plan) return plan
  }
  return yield* connectRuns({
    bank,
    approaches,
    scene,
    runs: translatedRuns({ bank, sites }),
    limit: 80,
  })
}

export function* connectRuns({
  bank,
  approaches,
  scene,
  runs,
  limit,
}: {
  bank: BankContext
  approaches: Point[][]
  scene: VectorScene
  runs: Iterable<OffsetRun>
  limit: number
}): Generator<void, RepairedBusDogbones | undefined> {
  const { pins, input, pitch, width } = bank
  const pads = pins.map((p) => p.from)
  const state = siteSearch({ input, pads, margin: 40 * pitch })
  if (!state) return
  const ranked = Array.from(runs).sort(
    (a, b) => Number(!!b.launch) - Number(!!a.launch) || a.score - b.score,
  )
  const tried = new Set<string>()
  const middle = (pins.length - 1) / 2
  const stride = 2 * (pitch + 2 * width)
  for (const { path, sign, launch: previous } of ranked) {
    const end = path.at(-1)!
    const key = [Math.round(end.x / stride), Math.round(end.y / stride)].join()
    if (!previous && tried.has(key)) continue
    const carriers = pins.map((p, i) =>
      offsetPath(path, (i - middle) * pitch * sign).reverse(),
    )
    if (
      !carriers.every(
        (c) =>
          scene.pathVisible(c) &&
          routedPathIsSelfClear(c, width / 2 + scene.margin),
      )
    )
      continue
    if (
      previous &&
      carriers.some((p, i) => distance(p[0], previous[i].at(-1)!) > 1e-6)
    )
      continue
    if (!previous) tried.add(key)
    if (tried.size > limit) return
    for (const fromPads of [true, false]) {
      if (previous && !fromPads) break
      const launch =
        previous ??
        (yield* routeSites({
          state,
          sites: carriers.map((c) => c[0]),
          trial: { passes: 40, conflicts: Infinity },
          fromPads,
          expansions: 300000,
        }))
      if (!launch) continue
      const lanes = pins.map(({ connection, from }, i) => ({
        connection,
        from,
        launch: launch[i],
        landing: approaches[i],
        carrier: carriers[i],
      }))
      const plan = assembleBank({ input, bank: lanes, surface: "top" })
      if (plan) return plan
    }
  }
}
