import { BoardGrid, type Cell, type NetId } from "./board-branches/board-grid"
import { BranchSearch } from "./board-branches/branch-search"
import type { Tree } from "./board-branches/connection-trees"
import { negotiateArrayAccess } from "./board-branches/negotiate-branches"
import type { RepairedBusDogbones } from "./repair-bus-dogbones"
import { ballLattice } from "./shared-landing-candidates"
import {
  applyApproaches,
  getContacts,
  hasExit,
  rerouteApproach,
  surfaceTree,
} from "./surface-approaches"
import type { Point, SimpleRouteJson, Trace } from "./types"

function reserveLaunchSide(
  grid: BoardGrid,
  plan: RepairedBusDogbones,
  moving: Map<Trace, Tree>,
): void {
  const launches = plan.escapes
    .filter((t) => !moving.has(t))
    .map((t) => t.route.at(-2)!)
  const [first, last] = [launches[0], launches.at(-1)!]
  if (!first || !last) return
  const vertical = Math.abs(last.y - first.y) > Math.abs(last.x - first.x)
  const axis = vertical ? "x" : "y"
  if (!launches.every((p) => Math.abs(p[axis] - first[axis]) < 1e-6)) return
  const ball = Array.from(moving.keys())[0].route[0]
  const direction = Math.sign(ball[axis] - first[axis])
  const cut = grid.cell(first)
  const stop = vertical ? grid.x(cut) : grid.y(cut)
  for (let cell = 0; cell < grid.area; cell++) {
    const pos = vertical ? grid.x(cell) : grid.y(cell)
    if ((pos - stop) * direction < 0) grid.blocked[cell] = -1
  }
}

function groupBallExits({
  grid,
  balls,
  center,
}: {
  grid: BoardGrid
  balls: { id: NetId; start: Cell }[]
  center: Point
}): Tree[] {
  const branches = new Map<NetId, Tree>()
  // A pad nearer the outside can supply a shared exit for a sibling.
  const middle = grid.cell(center)
  const outer = (cell: Cell): number => Math.abs(grid.x(cell) - grid.x(middle))
  const along = (cell: Cell): number => Math.abs(grid.y(cell) - grid.y(middle))
  balls.sort(
    (a, b) =>
      a.id - b.id ||
      outer(b.start) - outer(a.start) ||
      along(b.start) - along(a.start),
  )
  for (const pad of balls) {
    const tree = surfaceTree(pad)
    const previous = branches.get(pad.id)
    if (previous) previous.branches.push(...tree.branches)
    else branches.set(pad.id, tree)
  }
  return [...branches.values()]
}

export function* preserveArrayAccess({
  input,
  plan,
  componentId,
}: {
  input: SimpleRouteJson
  plan: RepairedBusDogbones
  componentId: string
}): Generator<void, boolean> {
  if (!BoardGrid.canSubdivide(input)) return false
  const grid = new BoardGrid(
    { ...plan.input, obstacles: input.obstacles },
    { subdivide: true },
  )
  const { owner, pending, padOwners } = getContacts(input, grid)
  const points: Point[] = []
  const cells = new Map<Cell, NetId>()
  for (const [index, pad] of input.obstacles.entries()) {
    if (pad.componentId !== componentId || pad.shape !== "circle") continue
    points.push(pad.center)
    cells.set(grid.cell(pad.center), padOwners[index])
  }
  if (!ballLattice(points)) return false
  const moving = new Map<Trace, Tree>()
  for (const trace of plan.escapes) {
    const start = grid.cell(trace.route[0])
    if (!cells.has(start)) continue
    const via = trace.route.at(-2)
    if (via?.route_type !== "via") return false
    moving.set(trace, surfaceTree({ start, id: owner(trace) }, grid.cell(via)))
    cells.delete(start)
  }
  if (!moving.size) return false
  const center = { x: 0, y: 0 }
  for (const p of points) {
    center.x += p.x
    center.y += p.y
  }
  center.x /= points.length
  center.y /= points.length
  const balls = [...cells]
    .filter(([, id]) => id > 0)
    .map(([start, id]) => ({ start, id }))
  const trees = [...moving.values(), ...groupBallExits({ grid, balls, center })]
  const search = new BranchSearch(grid, { bidirectional: true })
  for (const certify of [false, true]) {
    grid.relaxedPads = !certify
    grid.reset(padOwners, true)
    grid.relaxedPads = true
    for (const trace of plan.traces) grid.reserveTrace(trace, owner(trace))
    for (const trace of plan.escapes) {
      const route = moving.has(trace) ? trace.route.slice(-2) : trace.route
      grid.reserveTrace({ ...trace, route }, owner(trace))
    }
    reserveLaunchSide(grid, plan, moving)
    if (certify) {
      const previous = grid.blocked.slice()
      for (const [trace, tree] of moving)
        grid.reserveTrace(rerouteApproach({ trace, grid, tree }), tree.id)
      const trapped = pending.filter(
        (p) =>
          !cells.has(p.start) && previous[p.start] !== -1 && !hasExit(grid, p),
      )
      for (const p of trapped) trees.push(surfaceTree(p))
      grid.blocked.set(previous)
    }
    if (!(yield* negotiateArrayAccess({ search, trees, certify }))) return false
  }
  return applyApproaches({ input, plan, grid, moving })
}
