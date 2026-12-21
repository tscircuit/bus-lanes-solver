import { MinHeap } from "./min-heap"
import { VectorScene } from "./vector-scene"
import { meanPoint } from "./route-site-row"
import { headingOf, type OffsetRun } from "./extend-field-row"
import { distance, simplify } from "./geometry"
import type { Point } from "./types"
import type { CornerRow } from "./corner-rows"

const dx = [1, 1, 0, -1, -1, -1, 0, 1]
const dy = [0, 1, 1, 1, 0, -1, -1, -1]
interface Step {
  p: Point
  head: number
  cost: number
  sign: number
  prev?: Step
  f: number
}
type SearchKey = string

function estimate(point: Point, target: Point): number {
  const x = Math.abs(point.x - target.x)
  const y = Math.abs(point.y - target.y)
  return Math.max(x, y) + (Math.SQRT2 - 1) * Math.min(x, y)
}

function exitClear(
  scene: VectorScene,
  sites: Point[],
  start: Point,
  end: Point,
): boolean {
  for (const p of sites) {
    if (
      !scene.visible(p, { x: p.x + end.x - start.x, y: p.y + end.y - start.y })
    )
      return false
  }
  return true
}

function toRun({ bank }: CornerRow, last: Step): OffsetRun {
  const { p, head, sign } = last
  const path: Point[] = []
  for (let step: Step | undefined = last; step; step = step.prev)
    path.push(step.p)
  let total = 0
  for (const [i, pin] of bank.pins.entries()) {
    const offset = (i - (bank.pins.length - 1) / 2) * bank.pitch * sign
    total += distance(pin.from, {
      x: p.x - dy[head] * offset,
      y: p.y + dx[head] * offset,
    })
  }
  return {
    path: simplify(path.reverse()),
    score: last.cost / 2 + total / bank.pins.length,
    sign,
  }
}

// A connector may have no legal straight escape toward the package. Search
// from the fixed drill row, keeping its full width through every bend. Each
// axis-aligned leg in reach of the connector is a possible second via row.
export function* searchFreeRow(
  row: CornerRow,
  scale: number,
  thin: VectorScene,
  compact: boolean | "extended",
): Generator<void, OffsetRun[]> {
  const { bank, sites } = row
  const { pins, pitch, width } = bank
  const start = meanPoint(sites)
  const target = meanPoint(pins.map((p) => p.from))
  const radius = ((pins.length - 1) * pitch) / 2
  const scene = new VectorScene(
    bank.input,
    thin.connection,
    width + radius * 2,
    bank.copper,
  )
  let grid = pitch * scale
  if (compact) grid = Math.max(width, Math.round(grid / width) * width)
  const tangent = grid * Math.ceil((radius * (Math.SQRT2 - 1) + width) / grid)
  let lead = Math.max(tangent, Math.ceil(radius / grid) * grid)
  let reach = Math.min(32 * pitch, distance(start, target) / 2)
  // A trapped row may need an immediate turn and a longer connector escape.
  if (compact) {
    lead = tangent
    reach = 32 * pitch
    // Use the full surface search window when a nearby row blocks a shorter landing.
    if (compact === "extended") reach = 40 * pitch
  }
  const queue = new MinHeap<Step>()
  const best = new Map<SearchKey, number>()
  const hits = new Set<SearchKey>()
  const runs: OffsetRun[] = []
  const heading = headingOf(sites)
  queue.push({ p: start, head: heading, cost: 0, sign: 1, f: 0 })
  queue.push({ p: start, head: (heading + 4) % 8, cost: 0, sign: -1, f: 0 })
  for (let n = 0; queue.length && n < 120_000; n++) {
    if (n % 256 === 0) yield
    const item = queue.pop()
    const { p, head, cost, sign } = item
    if (item.prev && head % 2 === 0 && estimate(p, target) <= reach) {
      const key = [
        Math.round(p.x / pitch),
        Math.round(p.y / pitch),
        head,
        sign,
      ].join()
      if (!hits.has(key)) {
        hits.add(key)
        runs.push(toRun(row, item))
        if (runs.length === 512) break
      }
    }
    for (const turn of item.prev ? [0, 1, -1] : [0]) {
      const h = (head + turn + 8) % 8
      let size = grid
      if (!item.prev) size = lead
      if (turn) size = 2 * tangent
      const end = {
        x: +(p.x + dx[h] * size).toFixed(7),
        y: +(p.y + dy[h] * size).toFixed(7),
      }
      let next = cost + size
      if (h % 2) next += size * (Math.SQRT2 - 1)
      if (turn) next += 3 * tangent
      const key = [
        Math.round(end.x / grid),
        Math.round(end.y / grid),
        h,
        sign,
      ].join()
      if ((best.get(key) ?? Infinity) <= next + 1e-6) continue
      // A circular cap at the start would collide with the neighboring bank
      // behind the drills. Check the actual parallel stubs on this leg.
      if (!item.prev && !exitClear(thin, sites, start, end)) continue
      if (item.prev && !scene.visible(p, end)) continue
      best.set(key, next)
      queue.push({
        p: end,
        cost: next,
        sign,
        head: h,
        prev: item,
        f: next + 1.2 * estimate(end, target),
      })
    }
  }
  return runs
}
