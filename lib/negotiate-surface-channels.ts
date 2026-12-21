import { GridHeap } from "./grid-heap"
import type { ChannelPath, SurfaceChannelGrid } from "./surface-channel-grid"
import type { Connection, Point } from "./types"

export interface Channel {
  connection: Connection
  carriers: number[]
  allowDirect: boolean
  maxLength: number
  timing?: { target: number; slack: number }
}

export function octileDistance(a: Point, b: Point): number {
  const dx = Math.abs(a.x - b.x)
  const dy = Math.abs(a.y - b.y)
  return Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy)
}

function gridDistance(a: number, b: number, columns: number): number {
  const dx = Math.abs((a % columns) - (b % columns))
  const dy = Math.abs(Math.floor(a / columns) - Math.floor(b / columns))
  return Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy)
}

function squaredDistance(a: number, b: number, columns: number): number {
  return (
    ((a % columns) - (b % columns)) ** 2 +
    (Math.floor(a / columns) - Math.floor(b / columns)) ** 2
  )
}

interface SearchBuffers {
  directions: number[]
  heap: GridHeap
  closed: Uint32Array
  seen: Uint32Array
  firstVia: Int32Array
  parent: Int32Array
  length: Float64Array
  cost: Float64Array
  generation: number
  expansions: number
}

function searchBuffers(grid: SurfaceChannelGrid): SearchBuffers {
  const { size, columns: w } = grid
  return {
    directions: [1, 1 + w, w, w - 1, -1, -1 - w, -w, 1 - w],
    heap: new GridHeap(size),
    closed: new Uint32Array(size),
    seen: new Uint32Array(size),
    firstVia: new Int32Array(size),
    parent: new Int32Array(size),
    length: new Float64Array(size),
    cost: new Float64Array(size),
    generation: 0,
    expansions: 0,
  }
}

function tracePath({
  grid,
  parent,
  end,
  reverse,
}: {
  grid: SurfaceChannelGrid
  parent: Int32Array
  end: number
  reverse: boolean
}): ChannelPath {
  const cells: number[] = []
  for (let id = end; id >= 0; id = parent[id]) {
    cells.push(id < grid.drills ? id : id - grid.drills)
  }
  if (!reverse) cells.reverse()
  return grid.path(cells)
}

/** The last search plane is a second view of the pad layer after landing.
 * It shares that layer's occupancy and cannot take a third via. */
function* searchChannel({
  grid,
  buffers,
  channel,
  index,
  penalty,
  reverse,
}: {
  grid: SurfaceChannelGrid
  buffers: SearchBuffers
  channel: Channel
  index: number
  penalty: number
  reverse: boolean
}): Generator<void, ChannelPath | null> {
  const { heap, parent, length, cost, closed, seen, firstVia, directions } =
    buffers
  const { columns, area, fixed, occupancy, history, drills, step } = grid
  const { timing, connection, carriers } = channel
  const pads = connection.pointsToConnect
  const start = grid.cell(pads[Number(reverse)])
  const end = grid.cell(pads[Number(!reverse)])
  const generation = ++buffers.generation
  const span = Math.sqrt(squaredDistance(start, end, columns))
  const escapeLimit = span * (2 / 3)
  const limit = channel.maxLength / step
  const target = (timing?.target ?? 0) / step
  // Costs are expressed in cells. Untimed controls pay more for a via
  // because they may stay entirely on the pad layer.
  const launchCost = timing ? 1.5 / step : 3 / step
  const returnLayer = [grid.layers.length]
  const turnCost = 1.5
  const distanceWeight = 1.8
  heap.clear()
  heap.push(start, 0, 0)
  parent[start] = -1
  seen[start] = generation
  length[start] = 0
  cost[start] = 0
  firstVia[start] = -1
  let expansions = 0
  while (heap.length && expansions < 170_000) {
    heap.pop()
    const id = heap.id
    closed[id] = generation
    buffers.expansions++
    if (++expansions % 512 === 0) yield
    if (id === end + drills || (channel.allowDirect && id === end))
      return tracePath({ grid, parent, end: id, reverse })
    const xy = id % area
    const onCarrier = id >= area && id < drills
    const landed = id >= drills
    const cell = landed ? xy : id
    const heading = id - parent[id]
    const wireCost = timing && !onCarrier ? 1.6 : 1
    for (let j = 0; j < 8; j++) {
      const d = directions[j]
      const next = id + d
      const key = cell + d
      if (
        closed[next] === generation ||
        (fixed[key] !== 0 && fixed[key] !== index + 1)
      )
        continue
      const travel = j % 2 ? Math.SQRT2 : 1
      const distance = length[id] + travel
      if (timing && id < area && distance > escapeLimit) continue
      if (
        landed &&
        squaredDistance(xy + d, firstVia[id], columns) < grid.wireToVia ** 2
      )
        continue
      const congestion = occupancy[key] * penalty + history[key]
      const bend =
        heading === d || heading >= area || parent[id] < 0 ? 0 : turnCost
      const score = cost[id] + travel * (wireCost + congestion) + bend
      if (seen[next] === generation && cost[next] <= score) continue
      const remaining = gridDistance(xy + d, end, columns)
      if (distance + remaining > limit) continue
      length[next] = distance
      cost[next] = score
      seen[next] = generation
      parent[next] = id
      firstVia[next] = firstVia[id]
      heap.push(
        next,
        score,
        score + distanceWeight * remaining + (onCarrier ? launchCost : 0),
      )
    }

    const drill = drills + xy
    if (landed || fixed[drill]) continue
    if (
      onCarrier &&
      squaredDistance(xy, firstVia[id], columns) < grid.pitch ** 2
    )
      continue
    const remaining = gridDistance(xy, end, columns)
    if (onCarrier && timing && remaining > escapeLimit) continue
    // A short landing must leave only a tunable deficit. The carrier and
    // its two barrels are budgeted before placing either transition.
    const deficit = onCarrier ? Math.max(0, target - length[id] - remaining) : 0
    if (timing && deficit * step > timing.slack) continue
    const viaCongestion =
      (occupancy[drill] * penalty + history[drill]) * grid.pitch
    const destinations = onCarrier ? returnLayer : carriers
    for (const layer of destinations) {
      const next = xy + layer * area
      if (closed[next] === generation) continue
      const innerCost = !onCarrier && layer > 1 ? 4 / step : 0
      const score =
        cost[id] + launchCost + innerCost + viaCongestion + deficit * 6
      if (seen[next] === generation && cost[next] <= score) continue
      length[next] = length[id]
      cost[next] = score
      seen[next] = generation
      parent[next] = id
      firstVia[next] = onCarrier ? firstVia[id] : xy
      heap.push(
        next,
        score,
        score + distanceWeight * remaining + (onCarrier ? 0 : launchCost),
      )
    }
  }
  return null
}

/** Negotiate only the explicitly requested connections. Reuse the raster
 * and search buffers across passes, releasing each wire before its search. */
export function* negotiateSurfaceChannels({
  grid,
  channels,
}: {
  grid: SurfaceChannelGrid
  channels: Channel[]
}): Generator<void, ChannelPath[] | null> {
  const buffers = searchBuffers(grid)
  const paths: ChannelPath[] = []
  let active = channels.map((_, index) => index)
  for (let round = 0; round < 220; round++) {
    const penalty = Math.min(25, 1.5 + round * 0.18)
    for (const index of active) {
      if (buffers.expansions >= 60_000_000) return null
      const old = paths[index]
      if (old) grid.mark(old, -1)
      const path = yield* searchChannel({
        grid,
        buffers,
        index,
        channel: channels[index],
        penalty,
        reverse: round % 2 === 1,
      })
      if (!path && !old) return null
      paths[index] = path ?? old
      grid.mark(paths[index], 1)
    }
    for (let i = 0; i < grid.size; i++) grid.history[i] *= 0.997
    const conflicts: number[] = []
    active = []
    for (const [index, path] of paths.entries()) {
      grid.mark(path, -1)
      conflicts[index] = grid.conflicts(path)
      grid.mark(path, 1)
      if (conflicts[index]) active.push(index)
    }
    if (!active.length) return paths
    active.sort((a, b) => conflicts[b] - conflicts[a])
    yield
  }
  return null
}
