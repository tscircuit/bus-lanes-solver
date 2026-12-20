import { staggeredFieldRows } from "./staggered-field-rows"
import type { BankContext } from "./find-via-rows"
import { distance } from "./geometry"
import {
  meanPoint,
  routeSites,
  siteSearch,
  type SiteSearch,
} from "./route-site-row"
import type { Point } from "./types"

interface Row {
  sites: Point[]
  exit: Point
  score: number
  pads: Point[]
}
interface Layout {
  rows: Row[]
  score: number
}

const corners = [
  { x: -1, y: -1 },
  { x: -1, y: 1 },
  { x: 1, y: -1 },
  { x: 1, y: 1 },
]

interface Anchor {
  pad: Point
  index: number
}

function* anchors(pads: Point[]): Generator<Anchor> {
  for (const [i, pad] of pads.entries()) {
    for (const index of new Set([0, i, pads.length - 1])) yield { pad, index }
  }
}

// Prefer rows that can leave towards their connector. Keep both axes
// available when approaching the package diagonally.
function rowDirections(source: Point, center: Point): Point[] {
  const dx = Math.abs(source.x - center.x)
  const dy = Math.abs(source.y - center.y)
  const steps: Point[] = []
  for (const sign of [-1, 1]) {
    if (dx >= 0.4 * dy) steps.push({ x: 0, y: sign })
    if (dy >= 0.4 * dx) steps.push({ x: sign, y: 0 })
  }
  return steps
}

function rowScore(
  row: Omit<Row, "score">,
  center: Point,
  pitch: number,
): number {
  const { sites, pads, exit } = row
  const lengths = sites.map((site, i) => distance(site, pads[i]))
  const direct = lengths.filter((v) => v < pitch).length
  const mean = meanPoint(sites)
  const projection = (mean.x - center.x) * exit.x + (mean.y - center.y) * exit.y
  return (
    lengths.reduce((sum, v) => sum + v) / pads.length -
    2 * pitch * direct -
    projection * 0.24
  )
}

function* proposals({
  bank,
  center,
}: {
  bank: BankContext
  center: Point
}): Generator<Row> {
  const pads = bank.pins.map((p) => p.to)
  const source = meanPoint(bank.pins.map((p) => p.from))
  const { pitch } = bank
  const directions = rowDirections(source, center)
  const seen = new Set<string>()
  for (const { pad, index } of anchors(pads)) {
    for (const corner of corners) {
      for (const step of directions) {
        const x = pad.x + (corner.x * pitch) / 2 - step.x * pitch * index
        const y = pad.y + (corner.y * pitch) / 2 - step.y * pitch * index
        const key = [x.toFixed(6), y.toFixed(6), step.x, step.y].join()
        if (seen.has(key)) continue
        seen.add(key)
        const sites = pads.map((_, j) => ({
          x: +(x + step.x * pitch * j).toFixed(6),
          y: +(y + step.y * pitch * j).toFixed(6),
        }))
        const exit = {
          x: Math.abs(step.y) * Math.sign(source.x - center.x),
          y: Math.abs(step.x) * Math.sign(source.y - center.y),
        }
        const row = { sites, exit, pads }
        yield { ...row, score: rowScore(row, center, pitch) }
      }
    }
  }
}

function obstructs(a: Point, b: Point, heading: Point, pitch: number): boolean {
  const x = b.x - a.x,
    y = b.y - a.y
  const run = x * heading.x + y * heading.y
  return (
    run > 0 && run < 6 * pitch && Math.abs(x * heading.y - y * heading.x) < 1e-6
  )
}
function side(a: Point, b: Point, c: Point): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
}
function penalty(a: Row, b: Row, pitch: number): number {
  let score = 0
  for (const [i, s] of a.sites.entries())
    for (const [j, t] of b.sites.entries()) {
      if (
        distance(s, t) < pitch / 2 ||
        obstructs(s, t, a.exit, pitch) ||
        obstructs(t, s, b.exit, pitch)
      )
        return Infinity
      const p = a.pads[i],
        q = b.pads[j]
      if (
        side(p, s, q) * side(p, s, t) < 0 &&
        side(q, t, p) * side(q, t, s) < 0
      )
        score++
    }
  return score
}
function* packRows(pools: Row[][], pitch: number): Generator<void, Layout[]> {
  let layouts: Layout[] = [{ score: 0, rows: [] }]
  for (const [index, pool] of pools.entries()) {
    const next: Layout[] = []
    const pairs = new Map<Row, number[]>()
    for (const prev of pools.slice(0, index).flat()) {
      pairs.set(
        prev,
        pool.map((o) => penalty(prev, o, pitch)),
      )
      yield
    }
    for (const layout of layouts) {
      for (const [i, row] of pool.entries()) {
        let score = layout.score + row.score
        for (const other of layout.rows) score += pairs.get(other)![i]
        if (Number.isFinite(score))
          next.push({ rows: [...layout.rows, row], score })
      }
    }
    layouts = next.sort((a, b) => a.score - b.score).slice(0, 512)
  }
  return layouts
}
function* screen(rows: Row[], state: SiteSearch): Generator<void, Layout> {
  const trial = { passes: 18, conflicts: Infinity }
  yield* routeSites({
    state,
    sites: rows.flatMap((row) => row.sites),
    trial,
    expansions: 180000,
  })
  return { rows, score: trial.conflicts }
}
interface RoutedRows {
  staggered?: boolean
  sites: Point[][]
  paths: Point[][]
}

// Opposing buses can leave on opposite sides of the package without
// threading one carrier through the other row. Align an outer lane at
// either end of the wider bank and negotiate the shorter escape first.
function* opposingRows({
  banks,
  pool,
  state,
}: {
  banks: BankContext[]
  pool: Row[]
  state: SiteSearch
}): Generator<void | RoutedRows> {
  const [wide, narrow] = banks
  if (banks.length !== 2 || wide.pins.length <= narrow.pins.length) return
  const count = narrow.pins.length
  const tail = state.pads.slice(wide.pins.length)
  const source = meanPoint(narrow.pins.map((p) => p.from))
  const center = meanPoint(tail)
  const pads = [...tail, ...state.pads.slice(0, wide.pins.length)]
  const swapped = siteSearch({
    input: state.input,
    pads,
    margin: 15 * wide.pitch,
  })
  if (!swapped) return
  for (const { sites, exit } of pool.slice(0, 4)) {
    if ((source.x - center.x) * exit.x + (source.y - center.y) * exit.y >= 0)
      continue
    for (const end of [sites.slice(-count), sites.slice(0, count)]) {
      const row = end.map((p) => ({
        x: p.x - 2 * wide.pitch * exit.x,
        y: p.y - 2 * wide.pitch * exit.y,
      }))
      const paths = yield* routeSites({
        state: swapped,
        sites: [...row, ...sites],
        trial: { passes: 185, conflicts: Infinity, dense: true },
        fromPads: false,
        expansions: 2000000,
      })
      if (paths)
        yield {
          sites: [sites, row],
          paths: [...paths.slice(count), ...paths.slice(0, count)],
        }
    }
  }
}

export function* fieldRows({
  banks,
  state,
}: {
  banks: BankContext[]
  state: SiteSearch
}): Generator<void | RoutedRows> {
  const { pitch } = banks[0]
  const mean = meanPoint(state.pads)
  const center = { x: Math.round(mean.x), y: Math.round(mean.y) }
  const { grid } = state.search
  for (const sites of staggeredFieldRows(banks)) {
    const paths = yield* routeSites({
      state,
      sites: sites.flat(),
      trial: { passes: 150, conflicts: Infinity },
      expansions: 1500000,
    })
    if (paths) yield { sites, paths, staggered: true }
  }
  const pools = banks.map((bank) =>
    Array.from(proposals({ bank, center }))
      .filter((row) =>
        row.sites.every((p) => state.fixed[grid.cell(p) + grid.vias] === 0),
      )
      .sort((a, b) => a.score - b.score)
      .slice(0, 180),
  )
  yield* opposingRows({ banks, pool: pools[0], state })
  const layouts = yield* packRows(pools, pitch)
  const scores: Layout[] = []
  for (const { rows } of layouts.slice(0, 24))
    scores.push(yield* screen(rows, state))
  const best = scores.sort((a, b) => a.score - b.score)[0]
  if (!best) return
  for (const [i, pool] of pools.entries()) {
    for (const row of pool) {
      if (row === best.rows[i]) continue
      if (
        best.rows.some(
          (other, m) => m !== i && !Number.isFinite(penalty(row, other, pitch)),
        )
      )
        continue
      scores.push(yield* screen(best.rows.with(i, row), state))
    }
  }
  for (const { rows } of scores
    .sort((a, b) => a.score - b.score)
    .slice(0, 24)) {
    const sites = rows.map((row) => row.sites)
    const paths = yield* routeSites({
      state,
      sites: sites.flat(),
      trial: { passes: 135, conflicts: Infinity },
      expansions: 1500000,
    })
    if (paths) yield { sites, paths }
  }
}
