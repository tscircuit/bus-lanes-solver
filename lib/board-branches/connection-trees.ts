import type { Connection, ConnectionName, PcbPortId, Trace } from "../types"
import type { BoardGrid, Cell, NetId } from "./board-grid"

export interface Branch {
  /** Reserve an exit to any free drill site, without committing a new trace. */
  escape?: boolean
  siblingKeepout?: Cell[]
  start: Cell
  target: Cell
  attached: Cell[]
}
export interface BranchRoute {
  path: Cell[]
  samples: Cell[]
  retry?: boolean
}
export interface Tree {
  separateEnds?: boolean
  id: NetId
  terminals: Map<Cell, Connection>
  fixed: Map<Cell, Cell[]>
  seed: Cell[]
  branches: Branch[]
  routes: BranchRoute[]
  retry: boolean
}
export interface BoardTrees {
  trees: Tree[]
  treeByName: Map<ConnectionName, Tree>
  padOwners: NetId[]
  fixed: Trace[]
}

// A pad's connectedTo lists all electrically equivalent ports. A branch
// may attach to an existing tree even when its trace has another name.
export function collectTrees(
  grid: BoardGrid,
  fixed: Trace[],
): BoardTrees | undefined {
  const trees: Tree[] = []
  const padOwners: NetId[] = []
  const treeByName = new Map<ConnectionName, Tree>()
  const byPort = new Map<PcbPortId, Tree>()
  const ports = new Map<PcbPortId, Cell>()
  for (const c of grid.input.connections) {
    for (const p of c.pointsToConnect) {
      if (!p.pcb_port_id) return
      // A net can list all of its pads as aliases. A specific terminal
      // must still occupy the same cell in both the fixed and open paths.
      const cell = grid.cell(p)
      const previous = ports.get(p.pcb_port_id)
      if (previous !== undefined && previous !== cell) return
      ports.set(p.pcb_port_id, cell)
    }
  }
  for (const pad of grid.input.obstacles) {
    const ids = pad.connectedTo.filter((id) => ports.has(id))
    if (!ids.length) {
      padOwners.push(-1)
      continue
    }
    let tree = byPort.get(ids[0])
    if (!tree) {
      tree = {
        id: trees.length + 1,
        terminals: new Map(),
        fixed: new Map(),
        seed: [],
        branches: [],
        routes: [],
        retry: true,
      }
      trees.push(tree)
    }
    for (const id of ids) {
      if (byPort.has(id) && byPort.get(id) !== tree) return
      byPort.set(id, tree)
    }
    padOwners.push(tree.id)
  }
  const routed = new Set(fixed.map((t) => t.connection_name))
  for (const c of grid.input.connections) {
    const tree = byPort.get(c.pointsToConnect[0]?.pcb_port_id!)
    if (!tree) return
    treeByName.set(c.name, tree)
    const cells: Cell[] = []
    for (const p of c.pointsToConnect) {
      if (byPort.get(p.pcb_port_id!) !== tree) return
      const cell = grid.cell(p)
      cells.push(cell)
      tree.terminals.set(cell, c)
    }
    if (!routed.has(c.name)) continue
    const [a, b] = cells
    tree.fixed.set(a, [...(tree.fixed.get(a) ?? []), b])
    tree.fixed.set(b, [...(tree.fixed.get(b) ?? []), a])
  }
  return { trees, padOwners, treeByName, fixed }
}

function connectedCells(
  start: Cell,
  { remaining, fixed }: { remaining: Set<Cell>; fixed: Tree["fixed"] },
): Cell[] {
  const cells: Cell[] = []
  const stack = [start]
  while (stack.length) {
    const cell = stack.pop()!
    if (!remaining.delete(cell)) continue
    cells.push(cell)
    const neighbors = fixed.get(cell)
    if (neighbors) stack.push(...neighbors.toReversed())
  }
  return cells
}

// Prim order gives the search a nearby target. It may stop at any point
// on the live tree. Crossing a completed bus also connects its other end.
export function spanTree(tree: Tree, grid: BoardGrid): void {
  const remaining = new Set(tree.terminals.keys())
  const state = { remaining, fixed: tree.fixed }
  tree.seed = connectedCells(remaining.values().next().value!, state)
  let added = tree.seed
  const nearest = new Map<Cell, { distance: number; target: Cell }>()
  while (remaining.size) {
    let best = Infinity
    let start = 0
    let target = 0
    for (const cell of remaining) {
      for (const next of added) {
        const distance =
          (grid.x(cell) - grid.x(next)) ** 2 +
          (grid.y(cell) - grid.y(next)) ** 2
        if (distance < (nearest.get(cell)?.distance ?? Infinity))
          nearest.set(cell, { distance, target: next })
      }
      const hit = nearest.get(cell)!
      if (hit.distance >= best) continue
      best = hit.distance
      start = cell
      target = hit.target
    }
    added = connectedCells(start, state)
    tree.branches.push({ start, target, attached: added })
  }
}
