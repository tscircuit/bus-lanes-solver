import type { BoardGrid, Cell, NetId } from "./board-branches/board-grid"
import { surfacePath } from "./board-branches/branch-traces"
import type { Tree } from "./board-branches/connection-trees"
import { validateBoardBranches } from "./board-branches/route-board-branches"
import { getIdConnectivityMap } from "./escape-site-reservations"
import { simplify } from "./geometry"
import { joinSignalEscapes } from "./join-signal-escapes"
import { padApproach } from "./multi-row-bank"
import type { RepairedBusDogbones } from "./repair-bus-dogbones"
import type { ConnectionName, Point, SimpleRouteJson, Trace } from "./types"

export type Contact = { id: NetId; start: Cell }
type NetName = string
interface Contacts {
  pending: Contact[]
  padOwners: NetId[]
  owner: (trace: Trace) => NetId
}

// Stop at the first legal through site. Its precise location belongs to
// the stage that actually routes this pad.
export function exitSteps(grid: BoardGrid, { id, start }: Contact): number {
  const w = grid.width
  const steps = [1, -1, w, -w, w + 1, w - 1, 1 - w, -w - 1]
  const reached = new Map<Cell, number>([[start, 0]])
  for (const [cell, depth] of reached) {
    if (!grid.blocked[cell + grid.vias]) return depth
    for (const step of steps) {
      const next = cell + step
      const owner = grid.blocked[next]
      if (owner !== 0 && owner !== id) continue
      if (!reached.has(next)) reached.set(next, depth + 1)
    }
  }
  return Infinity
}

// A point outside a cropped grid can alias a cell on a different row.
function insideGrid(p: Point, grid: BoardGrid): boolean {
  const { minX, minY, maxX, maxY } = grid.input.bounds
  return p.x >= minX && p.x <= maxX && p.y >= minY && p.y <= maxY
}

export function getContacts(input: SimpleRouteJson, grid: BoardGrid): Contacts {
  const map = getIdConnectivityMap(input)
  const owners = new Map<NetName, NetId>()
  const contacts = new Map<NetId, Cell[]>()
  const otherLayers = new Set<NetId>()
  const padOwners = input.obstacles.map((pad) => {
    const alias = pad.connectedTo[0]
    if (!alias) return -1
    const name = map.getNetConnectedToId(alias)
    if (!name) return -1
    const id = owners.get(name) ?? owners.size + 1
    owners.set(name, id)
    if (
      insideGrid(pad.center, grid) &&
      pad.layers.length === 1 &&
      pad.layers[0] === "top"
    ) {
      const cells = contacts.get(id) ?? []
      cells.push(grid.cell(pad.center))
      contacts.set(id, cells)
    } else {
      otherLayers.add(id)
    }
    return id
  })
  const routed = new Set(
    input.connections.flatMap((c) =>
      c.pointsToConnect
        .filter((p) => insideGrid(p, grid))
        .map((p) => grid.cell(p)),
    ),
  )
  const pending: Contact[] = []
  for (const [id, cells] of contacts) {
    // A surface pad can be the only one on its net when its peer is plated.
    if (cells.length < 2 && !otherLayers.has(id)) continue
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

export function surfaceTree({ id, start }: Contact, target?: Cell): Tree {
  const end = target ?? start
  return {
    id,
    seed: target === undefined ? [] : [target],
    terminals: new Map(),
    fixed: new Map(),
    branches: [
      { start, target: end, escape: target === undefined, attached: [] },
    ],
    routes: [],
    retry: true,
  }
}

export function rerouteApproach({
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
  // A newly projected row supplies only a drill. Its pad is the checked
  // grid terminal, whereas an existing approach may start off the lattice.
  const start = tree.branches[0].start
  const terminal = grid.cell(pad) === start ? pad : grid.point(start)
  const fromPad = padApproach(wires, terminal)
  const path = simplify(padApproach(fromPad.reverse(), site).reverse())
  const approach = path.map(({ x, y }) => ({ ...pad, x, y }))
  return { ...trace, route: [...approach, ...trace.route.slice(-2)] }
}

export function applyApproaches({
  input,
  plan,
  grid,
  moving,
}: {
  input: SimpleRouteJson
  plan: RepairedBusDogbones
  grid: BoardGrid
  moving: Map<Trace, Tree>
}): boolean {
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
