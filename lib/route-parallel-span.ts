import { BoardGrid, type Cell, type NetId } from "./board-branches/board-grid"
import { BranchSearch } from "./board-branches/branch-search"
import type { Tree } from "./board-branches/connection-trees"
import { surfacePath } from "./board-branches/branch-traces"
import { negotiateSurface } from "./board-branches/negotiate-branches"
import { supportsGrid } from "./board-branches/route-board-branches"
import { getBusBank, type BusBank } from "./get-bus-bank"
import { distance, simplify } from "./geometry"
import { padApproach } from "./multi-row-bank"
import { parallelSpans, type ParallelSpan } from "./parallel-spans"
import type { BankLane } from "./project-bus-bank"
import type {
  ConnectionName,
  PcbPortId,
  SimpleRouteJson,
  Terminal,
} from "./types"

export type SpanSearch = "initial" | "local" | "fromVia"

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

export function makeEnd({
  grid,
  site,
  pad,
  fromVia,
  id,
  wireOnly,
}: {
  wireOnly?: boolean
  grid: BoardGrid
  site: Cell
  pad: Terminal
  fromVia: boolean
  id: NetId
}): Tree {
  grid.reserveLanding({ site, owner: id, wireOnly })
  const terminal = grid.cell(pad)
  const start = fromVia ? site : terminal
  const target = fromVia ? terminal : site
  return {
    id,
    terminals: new Map(),
    fixed: new Map(),
    seed: [target],
    branches: [{ start, target, attached: [] }],
    routes: [],
    retry: true,
  }
}

function* connectSpan({
  search,
  pins,
  span,
  expansionLimit,
  fromVia,
}: {
  search: BranchSearch
  pins: BusBank["pins"]
  span: ParallelSpan
  expansionLimit: number
  fromVia: boolean
}): Generator<void, BankLane[] | undefined> {
  const { grid } = search
  const { first, last, stride } = span
  const ends = pins.map(({ from, to }, i) => [
    makeEnd({ grid, fromVia, site: first + i * stride, pad: from, id: i + 1 }),
    makeEnd({ grid, fromVia, site: last + i * stride, pad: to, id: i + 1 }),
  ])
  const trees = ends.flat()
  if (
    !(yield* negotiateSurface({
      search,
      trees,
      reverse: false,
      expansionLimit,
    }))
  )
    return
  return pins.map(({ connection, from, to }, i) => {
    const [a, b] = ends[i]
    // Normalize to the same pad-to-via order for both search directions.
    if (fromVia) {
      a.routes[0].path.reverse()
      b.routes[0].path.reverse()
    }
    const launch = surfacePath(grid, a.routes[0].path)
    const landing = surfacePath(grid, b.routes[0].path)
    return {
      connection,
      from,
      launch: simplify(padApproach(launch, from)),
      landing: simplify(padApproach(landing, to)),
      carrier: [grid.point(first + i * stride), grid.point(last + i * stride)],
    }
  })
}

// Where the projected banks cannot meet, move both drill rows as a pair.
// Only the two surface approaches negotiate. The common bottom run stays
// straight, with the same lane order and spacing at both ends.
export function* routeParallelSpan(
  input: SimpleRouteJson,
  mode: SpanSearch = "initial",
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
  const terminals = new Set<Cell>()
  type Contact = { terminal: Terminal; owner: NetId }
  const contacts = new Map<PcbPortId, Contact[]>()
  const traceOwners = new Map<ConnectionName, NetId>()
  for (const [i, { connection, from, to }] of pins.entries()) {
    for (const pad of [from, to]) {
      const cell = grid.cell(pad)
      if (terminals.has(cell)) return
      terminals.add(cell)
      if (!pad.pcb_port_id) continue
      const group = contacts.get(pad.pcb_port_id) ?? []
      group.push({ terminal: pad, owner: i + 1 })
      contacts.set(pad.pcb_port_id, group)
    }
    traceOwners.set(connection.name, i + 1)
  }
  const owners = input.obstacles.map((pad) => {
    // The same port can occur on several pads. Match its location even
    // when unit conversion puts the center across a grid boundary.
    for (const id of pad.connectedTo) {
      for (const { terminal, owner } of contacts.get(id) ?? []) {
        if (grid.cell(terminal) === grid.cell(pad.center)) return owner
        if (distance(terminal, pad.center) < 1e-6) return owner
      }
    }
    return -1
  })
  grid.reset(owners, true)
  for (const t of input.traces ?? [])
    grid.reserveTrace(t, traceOwners.get(t.connection_name ?? "") ?? -1)
  const spans = yield* parallelSpans({ grid, pins })
  if (!spans.length) return
  const search = new BranchSearch(grid)
  const fixed = grid.blocked.slice()
  // A replacement explores several neighboring layouts. Give each a
  // smaller shortlist and a shared expansion budget per via pair of rows.
  let expansionLimit = 3_000_000
  let count = spans.length
  if (mode === "local") {
    expansionLimit = 500_000
    count = 5
  }
  if (mode === "fromVia") {
    expansionLimit = 1_300_000
    count = 12
  }
  for (const span of spans.slice(0, count)) {
    grid.blocked.set(fixed)
    const lanes = yield* connectSpan({
      search,
      pins,
      span,
      expansionLimit,
      fromVia: mode === "fromVia",
    })
    if (lanes) yield lanes
  }
}
