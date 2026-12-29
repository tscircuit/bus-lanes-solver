import type { BoardGrid, Cell } from "./board-branches/board-grid"
import type { BusBank } from "./get-bus-bank"
import type { Point } from "./types"

export interface ParallelSpan {
  first: Cell
  last: Cell
  stride: number
  direction: number
  cost: number
}

interface Reach {
  launch: Uint32Array
  landing: Uint32Array
}

interface Sweep {
  grid: BoardGrid
  reach: Reach[]
  direction: number
  stride: number
  advance: number
  minRun: number
  sites: Uint8Array
}

// Count surface steps from a pad without crossing copper. Ignore the other
// moving lanes here. They negotiate exact paths only for shortlisted spans.
function surfaceDistances({
  grid,
  start,
  owner,
  queue,
}: {
  grid: BoardGrid
  start: Cell
  owner: number
  queue: Int32Array
}): Uint32Array {
  const { width, blocked } = grid
  const steps = new Uint32Array(grid.area)
  const offsets = [
    1,
    -1,
    width,
    -width,
    1 + width,
    1 - width,
    -1 + width,
    -1 - width,
  ]
  queue[0] = start
  steps[start] = 1
  let tail = 1
  for (let i = 0; i < tail; i++) {
    const cell = queue[i]
    for (const offset of offsets) {
      const next = cell + offset
      if (steps[next] !== 0 || (blocked[next] && blocked[next] !== owner))
        continue
      steps[next] = steps[cell] + 1
      queue[tail++] = next
    }
  }
  return steps
}

const BLOCKED = 0
const WIRE_ONLY = 1
const OPEN = 2

// A blocked wire interrupts the entire bank. A blocked drill only
// prevents this row from serving as a launch or landing site.
function classifyRow(sweep: Sweep, row: Cell): number {
  const { grid, reach, stride } = sweep
  const { area, vias, blocked } = grid
  let kind = OPEN
  for (let j = 0; j < reach.length; j++) {
    const cell = row + j * stride
    if (blocked[cell + area]) return BLOCKED
    if (blocked[cell + vias]) kind = WIRE_ONLY
  }
  return kind
}

// Only read the distance fields when a clear run is long enough for
// a common span. The two pin orders share the same physical row checks.
function bestSpan({
  sweep,
  first,
  count,
}: {
  sweep: Sweep
  first: Cell
  count: number
}): ParallelSpan | undefined {
  const { reach, direction, stride, advance, minRun, sites } = sweep
  let start = 0
  let cheapest = Infinity
  let begin = 0
  let best: ParallelSpan | undefined
  for (let i = 0; i < count; i++) {
    if (sites[i] === BLOCKED) {
      begin = i + 1
      cheapest = Infinity
      continue
    }
    const launchIndex = i - minRun
    if (launchIndex < begin) continue
    if (sites[launchIndex] === OPEN) {
      const row = first + launchIndex * direction
      let launch = 0
      for (let j = 0; j < reach.length; j++)
        launch += reach[j].launch[row + j * stride] || Infinity
      const cost = launch - (launchIndex * advance * reach.length) / 2
      if (cost < cheapest) {
        cheapest = cost
        start = row
      }
    }
    if (sites[i] !== OPEN || cheapest === Infinity) continue
    const row = first + i * direction
    let landing = 0
    for (let j = 0; j < reach.length; j++)
      landing += reach[j].landing[row + j * stride] || Infinity
    // Prefer a longer common run over equivalent independent escapes.
    const run = (i * advance * reach.length) / 2
    const cost = (cheapest + landing + run) / reach.length
    if (Number.isFinite(cost) && (!best || cost < best.cost))
      best = { first: start, last: row, stride, direction, cost }
  }
  return best
}

function center(grid: BoardGrid, pads: Point[]): Point {
  let x = 0,
    y = 0
  for (const pad of pads) {
    const site = grid.cell(pad)
    x += grid.x(site)
    y += grid.y(site)
  }
  return { x: x / pads.length, y: y / pads.length }
}

function* scanDirection({
  grid,
  reach,
  from,
  to,
  dx,
  dy,
  pitch,
}: {
  grid: BoardGrid
  reach: Reach[]
  from: Point
  to: Point
  dx: number
  dy: number
  pitch: number
}): Generator<ParallelSpan> {
  const { width, height } = grid
  const advance = Math.hypot(dx, dy)
  const travelX = to.x - from.x
  const travelY = to.y - from.y
  if (travelX * dx + travelY * dy < 0) return
  const distance = Math.hypot(travelX, travelY)
  const spacing = Math.ceil(pitch / advance - 1e-7)
  const span = spacing * (reach.length - 1)
  const direction = dx + width * dy
  const stride = (dx * width - dy) * spacing
  const pitchCells = Math.ceil(
    (grid.clearance + grid.diameter) / grid.step - 1e-7,
  )
  // Require a common run of at least a third of the pad separation,
  // capped at 24 drill pitches for widely separated endpoints.
  const minRun = Math.ceil(Math.min(distance / 3, 24 * pitchCells) / advance)
  const sites = new Uint8Array(Math.max(width, height))
  // Clip the starting edge to fit the whole bank. Enumerate each grid line
  // from its entry point so both parities of diagonal tracks are visited.
  const left = 1 + Math.max(0, dy * span)
  const right = width - 2 + Math.min(0, dy * span)
  const bottom = 1 + Math.max(0, -dx * span)
  const top = height - 2 + Math.min(0, -dx * span)
  if (right < left || top < bottom) return
  const startX = dx < 0 ? right : left
  const startY = dy < 0 ? top : bottom
  const sweep = { grid, reach, direction, stride, advance, minRun, sites }
  if (dx) {
    for (let y = bottom; y <= top; y++) {
      const vertical = stepsToEdge({
        direction: dy,
        position: y,
        low: bottom,
        high: top,
      })
      yield* scanLine({
        sweep,
        first: startX + y * width,
        length: Math.min(right - left, vertical),
      })
    }
  }
  if (dy) {
    for (let x = left; x <= right; x++) {
      if (dx && x === startX) continue
      const horizontal = stepsToEdge({
        direction: dx,
        position: x,
        low: left,
        high: right,
      })
      yield* scanLine({
        sweep,
        first: x + startY * width,
        length: Math.min(top - bottom, horizontal),
      })
    }
  }
}

function stepsToEdge({
  direction,
  position,
  low,
  high,
}: {
  direction: number
  position: number
  low: number
  high: number
}): number {
  if (direction > 0) return high - position
  if (direction < 0) return position - low
  return Infinity
}

function* scanLine({
  sweep,
  first,
  length,
}: {
  sweep: Sweep
  first: Cell
  length: number
}): Generator<ParallelSpan> {
  if (length < sweep.minRun) return
  const count = length + 1
  for (let i = 0; i < count; i++)
    sweep.sites[i] = classifyRow(sweep, first + i * sweep.direction)
  const forward = bestSpan({ sweep, first, count })
  if (forward) yield forward
  // Reverse pin order without changing the area swept by the bank.
  const last = first + sweep.stride * (sweep.reach.length - 1)
  const reverse = bestSpan({
    sweep: { ...sweep, stride: -sweep.stride },
    first: last,
    count,
  })
  if (reverse) yield reverse
}

// Keep distinct landing choices in the shortlist instead of spending the
// surface search budget on small translations of the same via rows.
function similarSpan({
  grid,
  a,
  b,
}: {
  grid: BoardGrid
  a: ParallelSpan
  b: ParallelSpan
}): boolean {
  if (a.direction !== b.direction || a.stride !== b.stride) return false
  const delta = Math.hypot(
    grid.x(a.first) - grid.x(b.first),
    grid.y(a.first) - grid.y(b.first),
    grid.x(a.last) - grid.x(b.last),
    grid.y(a.last) - grid.y(b.last),
  )
  return delta * grid.step < 6 * (grid.diameter + grid.clearance)
}

export function* parallelSpans({
  grid,
  pins,
}: {
  grid: BoardGrid
  pins: BusBank["pins"]
}): Generator<void, ParallelSpan[]> {
  const reach: Reach[] = []
  const queue = new Int32Array(grid.area)
  for (const [i, pin] of pins.entries()) {
    const owner = i + 1
    const launch = surfaceDistances({
      grid,
      start: grid.cell(pin.from),
      owner,
      queue,
    })
    const landing = surfaceDistances({
      grid,
      start: grid.cell(pin.to),
      owner,
      queue,
    })
    reach.push({ launch, landing })
    yield
  }
  const from = center(
    grid,
    pins.map((p) => p.from),
  )
  const to = center(
    grid,
    pins.map((p) => p.to),
  )
  if (from.x === to.x && from.y === to.y) return []
  const options: ParallelSpan[] = []
  const drill = (grid.diameter + grid.clearance) / grid.step
  const wire = 1 + grid.clearance / grid.step
  // Leave room for zero, one or two surface traces between adjacent drills.
  for (const gaps of [1, 0, 2]) {
    for (const [dx, dy] of [
      [1, 0],
      [0, 1],
      [1, 1],
      [1, -1],
      [-1, 0],
      [0, -1],
      [-1, 1],
      [-1, -1],
    ]) {
      const pitch = drill + gaps * wire
      for (const span of scanDirection({
        grid,
        reach,
        from,
        to,
        dx,
        dy,
        pitch,
      })) {
        if (gaps !== 1) span.cost += drill
        options.push(span)
      }
      yield
    }
  }
  const shortlist: ParallelSpan[] = []
  for (const span of options.sort((a, b) => a.cost - b.cost)) {
    if (shortlist.some((other) => similarSpan({ grid, a: span, b: other })))
      continue
    shortlist.push(span)
    if (shortlist.length === 20) break
  }
  return shortlist
}
