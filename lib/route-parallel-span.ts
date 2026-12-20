import { BoardGrid, type Cell, type NetId } from "./board-branches/board-grid"
import { BranchSearch } from "./board-branches/branch-search"
import type { Tree } from "./board-branches/connection-trees"
import { surfacePath } from "./board-branches/branch-traces"
import { negotiateSurface } from "./board-branches/negotiate-branches"
import { supportsGrid } from "./board-branches/route-board-branches"
import { getBusBank, type BusBank } from "./get-bus-bank"
import { simplify } from "./geometry"
import { padApproach } from "./multi-row-bank"
import { parallelSpans, type ParallelSpan } from "./parallel-spans"
import type { BankLane } from "./project-bus-bank"
import type { ConnectionName, SimpleRouteJson, Terminal } from "./types"

function spanGrid(input: SimpleRouteJson): BoardGrid | undefined {
  const pads = input.connections.flatMap((c) => c.pointsToConnect)
  const xs = pads.map((p) => p.x),
    ys = pads.map((p) => p.y)
  const { minX, maxX, minY, maxY } = input.bounds
  const step = input.minTraceWidth
  const margin =
    40 * ((input.minViaPadDiameter ?? 0) + (input.defaultObstacleMargin ?? 0))
  const bounds = {
    minX: Math.max(minX, Math.floor((Math.min(...xs) - margin) / step) * step),
    maxX: Math.min(maxX, Math.ceil((Math.max(...xs) + margin) / step) * step),
    minY: Math.max(minY, Math.floor((Math.min(...ys) - margin) / step) * step),
    maxY: Math.min(maxY, Math.ceil((Math.max(...ys) + margin) / step) * step),
  }
  if (!supportsGrid(input, bounds)) return
  return new BoardGrid({ ...input, bounds })
}

function makeEnd({
  grid,
  site,
  pad,
  id,
}: {
  grid: BoardGrid
  site: Cell
  pad: Terminal
  id: NetId
}): Tree {
  grid.reserveLanding({ site, owner: id })
  return {
    id,
    terminals: new Map(),
    fixed: new Map(),
    seed: [site],
    branches: [{ start: grid.cell(pad), target: site, attached: [] }],
    routes: [],
    retry: true,
  }
}

function* connectSpan({
  search,
  pins,
  span,
}: {
  search: BranchSearch
  pins: BusBank["pins"]
  span: ParallelSpan
}): Generator<void, BankLane[] | undefined> {
  const { grid } = search
  const { first, last, stride } = span
  const ends = pins.map(({ from, to }, i) => [
    makeEnd({ grid, site: first + i * stride, pad: from, id: i + 1 }),
    makeEnd({ grid, site: last + i * stride, pad: to, id: i + 1 }),
  ])
  const trees = ends.flat()
  if (
    !(yield* negotiateSurface({
      search,
      trees,
      reverse: false,
      expansionLimit: 3_000_000,
    }))
  )
    return
  return pins.map(({ connection, from, to }, i) => {
    const [a, b] = ends[i]
    const launch = surfacePath(grid, a.routes[0].path)
    const landing = surfacePath(grid, b.routes[0].path)
    return {
      connection,
      from,
      launch: simplify(padApproach(launch, from)),
      landing: simplify(padApproach(landing, to)),
      carrier: [grid.point(a.seed[0]), grid.point(b.seed[0])],
    }
  })
}

// Where the projected banks cannot meet, move both drill rows as a pair.
// Only the two surface approaches negotiate. The common bottom run stays
// straight, with the same lane order and spacing at both ends.
export function* routeParallelSpan(
  input: SimpleRouteJson,
): Generator<BankLane[] | void> {
  const grid = spanGrid(input)
  if (!grid) return
  // Each lane needs two distance fields. Bound their combined allocation
  // even when the grid fits the single-board cell limit.
  const fieldBytes = 2 * grid.area * Uint32Array.BYTES_PER_ELEMENT
  if (fieldBytes * input.connections.length > 192 * 1024 * 1024) return
  const pins =
    getBusBank(input.connections)?.pins ??
    input.connections.map((connection) => ({
      connection,
      from: connection.pointsToConnect[0],
      to: connection.pointsToConnect[1],
    }))
  const padOwners = new Map<Cell, NetId>()
  const traceOwners = new Map<ConnectionName, NetId>()
  for (const [i, { connection, from, to }] of pins.entries()) {
    for (const pad of [from, to]) {
      const cell = grid.cell(pad)
      if (padOwners.has(cell)) return
      padOwners.set(cell, i + 1)
    }
    traceOwners.set(connection.name, i + 1)
  }
  const owners = input.obstacles.map((pad) => {
    const id = padOwners.get(grid.cell(pad.center))
    if (!id) return -1
    const pin = pins[id - 1]
    if (
      ![pin.from, pin.to].some(
        (p) => p.pcb_port_id && pad.connectedTo.includes(p.pcb_port_id),
      )
    )
      return -1
    return id
  })
  grid.reset(owners, true)
  for (const t of input.traces ?? [])
    grid.reserveTrace(t, traceOwners.get(t.connection_name ?? "") ?? -1)
  const spans = yield* parallelSpans({ grid, pins })
  if (!spans.length) return
  const search = new BranchSearch(grid)
  const fixed = grid.blocked.slice()
  for (const span of spans) {
    grid.blocked.set(fixed)
    const lanes = yield* connectSpan({ search, pins, span })
    if (lanes) yield lanes
  }
}
