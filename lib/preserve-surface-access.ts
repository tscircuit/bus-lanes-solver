import { BoardGrid, type Cell, type NetId } from "./board-branches/board-grid"
import { BranchSearch } from "./board-branches/branch-search"
import { surfacePath } from "./board-branches/branch-traces"
import type { Tree } from "./board-branches/connection-trees"
import { negotiateSurface } from "./board-branches/negotiate-branches"
import { getIdConnectivityMap } from "./escape-site-reservations"
import { distance, pointSegmentDistanceToPoints, simplify } from "./geometry"
import { joinSignalEscapes } from "./join-signal-escapes"
import { validateBoardBranches } from "./board-branches/route-board-branches"
import { padApproach } from "./multi-row-bank"
import type { RepairedBusDogbones } from "./repair-bus-dogbones"
import type { ConnectionName, Point, SimpleRouteJson, Trace } from "./types"

type Contact = { id: NetId; start: Cell }
type NetName = string
interface Contacts {
  pending: Contact[]
  padOwners: NetId[]
  owner: (trace: Trace) => NetId
}

// Stop at the first legal through site. Its precise location belongs to
// the stage that actually routes this pad.
function hasExit(grid: BoardGrid, { id, start }: Contact): boolean {
  const w = grid.width
  const steps = [1, -1, w, -w, w + 1, w - 1, 1 - w, -w - 1]
  const reached = new Set([start])
  for (const cell of reached) {
    if (!grid.blocked[cell + grid.vias]) return true
    for (const step of steps) {
      const next = cell + step
      const owner = grid.blocked[next]
      if (owner === 0 || owner === id) reached.add(next)
    }
  }
  return false
}

function getContacts(input: SimpleRouteJson, grid: BoardGrid): Contacts {
  const map = getIdConnectivityMap(input)
  const owners = new Map<NetName, NetId>()
  const contacts = new Map<NetId, Cell[]>()
  const padOwners = input.obstacles.map((pad) => {
    const alias = pad.connectedTo[0]
    if (!alias) return -1
    const name = map.getNetConnectedToId(alias)
    if (!name) return -1
    const id = owners.get(name) ?? owners.size + 1
    owners.set(name, id)
    if (pad.layers.length === 1 && pad.layers[0] === "top") {
      const cells = contacts.get(id) ?? []
      cells.push(grid.cell(pad.center))
      contacts.set(id, cells)
    }
    return id
  })
  const routed = new Set(
    input.connections.flatMap((c) =>
      c.pointsToConnect.map((p) => grid.cell(p)),
    ),
  )
  const pending: Contact[] = []
  for (const [id, cells] of contacts) {
    if (cells.length < 2) continue
    for (const start of cells) {
      if (!routed.has(start)) pending.push({ id, start })
    }
  }
  const owner = (trace: Trace): NetId => {
    if (!trace.connection_name) return -1
    const net = map.getNetConnectedToId(trace.connection_name)
    if (!net) return -1
    return owners.get(net) ?? -1
  }
  return { pending, owner, padOwners }
}

function surfaceTree({ id, start }: Contact, target?: Cell): Tree {
  const end = target ?? start
  return {
    id,
    seed: [end],
    terminals: new Map(),
    fixed: new Map(),
    branches: [
      { start, target: end, escape: target === undefined, attached: [] },
    ],
    routes: [],
    retry: true,
  }
}

function approachesPad({
  trace,
  points,
  margin,
}: {
  trace: Trace
  points: Point[]
  margin: number
}): boolean {
  for (let i = 1; i < trace.route.length; i++) {
    const a = trace.route[i - 1]
    const b = trace.route[i]
    if (b.route_type === "via") break
    if (points.some((p) => pointSegmentDistanceToPoints(p, a, b) <= margin))
      return true
  }
  return false
}

function rerouteApproach({
  trace,
  grid,
  tree,
}: {
  trace: Trace
  grid: BoardGrid
  tree: Tree
}): Trace {
  const pad = trace.route[0]
  const site = trace.route.at(-3)
  if (pad?.route_type !== "wire" || site?.route_type !== "wire")
    throw Error("Expected a pad-to-via surface escape")
  const wires = surfacePath(grid, tree.routes[0].path)
  const fromPad = padApproach(wires, pad)
  const path = simplify(padApproach(fromPad.reverse(), site).reverse())
  const approach = path.map(({ x, y }) => ({ ...pad, x, y }))
  return { ...trace, route: [...approach, ...trace.route.slice(-2)] }
}

// Reserve access only around trapped pads. The temporary paths are never
// emitted. The opposite-layer carriers and both via rows remain unchanged.
export function* preserveSurfaceAccess(
  input: SimpleRouteJson,
  plan: RepairedBusDogbones,
): Generator<void, boolean> {
  if (!plan.escapes.length) return true
  const grid = new BoardGrid(plan.input)
  const { pending, owner, padOwners } = getContacts(input, grid)
  if (!pending.length) return true
  grid.reset(padOwners, true)
  for (const trace of plan.traces) grid.reserveTrace(trace, owner(trace))
  const carriers = grid.blocked.slice()
  for (const trace of plan.escapes) grid.reserveTrace(trace, owner(trace))
  const trapped = pending.filter((pad) => !hasExit(grid, pad))
  if (!trapped.length) return true

  const points = trapped.map(({ start }) => grid.point(start))
  const moving = new Map<Trace, Tree>()
  // Keep the drill and its two neighboring pitches available for negotiation.
  const margin = 3 * (grid.diameter + grid.clearance)
  grid.blocked.set(carriers)
  for (const trace of plan.escapes) {
    const id = owner(trace)
    if (!approachesPad({ trace, points, margin })) {
      grid.reserveTrace(trace, id)
      continue
    }
    const start = grid.cell(trace.route[0])
    const via = trace.route.at(-2)
    if (via?.route_type !== "via") return false
    const site = grid.cell(via)
    moving.set(trace, surfaceTree({ id, start }, site))
    grid.reserveTrace({ ...trace, route: trace.route.slice(-2) }, id)
  }
  // Clearing one side of a component must not seal off its neighbor.
  const affected = pending.filter(({ start }) => {
    const pad = grid.point(start)
    return points.some((p) => distance(p, pad) <= margin)
  })
  const trees = [...affected.map((pad) => surfaceTree(pad)), ...moving.values()]
  const solved = yield* negotiateSurface({
    trees,
    search: new BranchSearch(grid),
    reverse: false,
    trial: { passes: 150, conflicts: Infinity, rotate: 1, heuristic: 1.6 },
  })
  if (!solved) return false
  const updates = new Map<Trace, Trace>()
  const byName = new Map<ConnectionName, Trace[]>()
  for (const trace of plan.escapes) {
    const tree = moving.get(trace)
    if (tree) updates.set(trace, rerouteApproach({ trace, grid, tree }))
    if (!trace.connection_name) return false
    const ends = byName.get(trace.connection_name) ?? []
    ends.push(updates.get(trace) ?? trace)
    byName.set(trace.connection_name, ends)
  }
  // Snapping the end of a grid path back to an off-grid pad can change
  // its clearance. Check the joined copper before committing any edits.
  const joined = plan.traces.map((carrier) => {
    const ends = carrier.connection_name && byName.get(carrier.connection_name)
    return ends ? joinSignalEscapes(carrier, ends) : carrier
  })
  if (
    !validateBoardBranches(
      { ...input, defaultObstacleMargin: grid.clearance },
      joined,
    )
  )
    return false
  for (const [trace, updated] of updates) trace.route = updated.route
  return true
}
