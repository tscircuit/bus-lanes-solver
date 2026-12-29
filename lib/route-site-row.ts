import type { Tree } from "./board-branches/connection-trees"
import { BoardGrid, type Cell } from "./board-branches/board-grid"
import { BranchSearch } from "./board-branches/branch-search"
import { surfacePath } from "./board-branches/branch-traces"
import {
  negotiateSurface,
  type SurfaceTrial,
} from "./board-branches/negotiate-branches"
import { supportsGrid } from "./board-branches/route-board-branches"
import { distance, simplify } from "./geometry"
import { padApproach } from "./multi-row-bank"
import { makeEnd } from "./route-parallel-span"
import type { ConnectionName, Point, SimpleRouteJson, Terminal } from "./types"

export function meanPoint(pads: Point[]): Point {
  let x = 0,
    y = 0
  for (const pad of pads) {
    x += pad.x
    y += pad.y
  }
  return { x: x / pads.length, y: y / pads.length }
}

// Only the top escape paths negotiate. No search can spend a third via.
export function siteSearch({
  input,
  pads,
  margin,
  owners,
}: {
  input: SimpleRouteJson
  pads: Terminal[]
  margin: number
  owners?: ReadonlyMap<ConnectionName, number>
}): SiteSearch | undefined {
  const xs = pads.map((p) => p.x),
    ys = pads.map((p) => p.y)
  const bounds = {
    minX: Math.max(input.bounds.minX, Math.floor(Math.min(...xs) - margin)),
    minY: Math.max(input.bounds.minY, Math.floor(Math.min(...ys) - margin)),
    maxX: Math.min(input.bounds.maxX, Math.ceil(Math.max(...xs) + margin)),
    maxY: Math.min(input.bounds.maxY, Math.ceil(Math.max(...ys) + margin)),
  }
  if (!supportsGrid(input, bounds)) return
  const grid = new BoardGrid({ ...input, bounds })
  grid.reset(
    input.obstacles.map((o) => {
      const i = pads.findIndex(
        (t) =>
          t.pcb_port_id &&
          o.connectedTo.includes(t.pcb_port_id) &&
          distance(o.center, t) < 1e-6,
      )
      if (i < 0) return -1
      return i + 1
    }),
    true,
  )
  for (const trace of input.traces ?? []) {
    const owner = trace.connection_name && owners?.get(trace.connection_name)
    grid.reserveTrace(trace, owner || -1)
  }
  return {
    input,
    search: new BranchSearch(grid),
    fixed: grid.blocked.slice(),
    pads,
  }
}
export interface SiteSearch {
  input: SimpleRouteJson
  search: BranchSearch
  fixed: Int32Array
  pads: Terminal[]
}
// Same-pad branches may share wire, but each must clear every other
// drill in the tree, whichever end starts the search.
function reserveSiblingDrills({
  tree,
  grid,
  fromPads,
}: {
  fromPads: boolean
  tree: Tree
  grid: BoardGrid
}): void {
  const offsets = grid.offsets((grid.step + grid.diameter) / 2 + grid.clearance)
  for (const branch of tree.branches) {
    const cells = new Set<Cell>()
    for (const other of tree.branches) {
      if (other === branch) continue
      const drill = fromPads ? other.target : other.start
      for (const offset of offsets) {
        const cell = drill + offset
        if (grid.blocked[cell] === tree.id) cells.add(cell)
      }
    }
    branch.siblingKeepout = Array.from(cells)
  }
}

export function* routeSites({
  state,
  sites,
  trial,
  fromPads = true,
  expansions,
  padIndices,
  wireOnly,
}: {
  wireOnly?: ReadonlySet<Cell>
  state: SiteSearch
  sites: Point[]
  trial: SurfaceTrial
  fromPads?: boolean
  expansions: number
  padIndices?: number[]
}): Generator<void, Point[][] | undefined> {
  const { search, fixed, pads } = state
  const { grid } = search
  grid.blocked.set(fixed)
  const cells = sites.map((p) => grid.cell(p))
  if (
    cells.some(
      (c, i) =>
        c < 0 ||
        c >= grid.area ||
        (!wireOnly?.has(c) && fixed[c + grid.vias]) ||
        distance(sites[i], grid.point(c)) > 1e-6,
    )
  )
    return
  // Several requested branches can have a common physical pad. Reserve
  // their copper under one owner, retaining a separate path to each drill.
  const owners = new Map<Terminal, Tree>()
  const legs = cells.map((site, i) => {
    const index = padIndices?.[i] ?? i
    const pad = pads[index]
    const end = makeEnd({
      grid,
      pad,
      fromVia: !fromPads,
      site,
      wireOnly: wireOnly?.has(site),
      id: index + 1,
    })
    const tree = owners.get(pad) ?? end
    if (tree !== end) {
      tree.separateEnds = true
      tree.branches.push(end.branches[0])
    }
    owners.set(pad, tree)
    return { tree, pad, branch: tree.branches.length - 1 }
  })
  const trees = Array.from(owners.values())

  const order = fromPads ? trees.toReversed() : trees
  const shared = trees.filter((tree) => tree.separateEnds)
  if (!fromPads || trial.avoidSiblingDrills) {
    for (const tree of shared) reserveSiblingDrills({ tree, grid, fromPads })
  }
  if (!fromPads && shared.length) {
    // Let the edge pins claim their exits before the innermost contact.
    const xs = pads.map((p) => p.x)
    const ys = pads.map((p) => p.y)
    const center = {
      x: (Math.min(...xs) + Math.max(...xs)) / 2,
      y: (Math.min(...ys) + Math.max(...ys)) / 2,
    }
    const nearest = trees.reduce((a, b) =>
      distance(pads[a.id - 1], center) <= distance(pads[b.id - 1], center)
        ? a
        : b,
    )
    order.splice(order.indexOf(nearest), 1)
    order.push(nearest)
  }
  if (
    !(yield* negotiateSurface({
      trees: order,
      search,
      reverse: fromPads,
      trial,
      expansionLimit: expansions,
    }))
  )
    return
  return legs.map(({ tree, pad, branch }) => {
    const route = tree.routes[branch].path
    const path = surfacePath(grid, fromPads ? route : route.toReversed())
    return simplify(padApproach(path, pad))
  })
}
