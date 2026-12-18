import type { BoardGrid } from "./board-grid"
import { BranchSearch } from "./branch-search"
import type { BoardTrees, BranchRoute, Tree } from "./connection-trees"

interface Phase {
  passes: number
  heuristic: number
  viaLimit: number
  history: number
  increase: number
  initial?: number
  reach?: number
  refresh?: number
  release?: number
  spread?: number
  push?: number
  spring?: number
}

// Start with conservative raster clearance. Open the narrow gaps only
// after the cheapest conflict set stabilizes. The final pass increases the
// cost of persistent conflicts, with less bias towards the nearest target.
const coarse: Phase = {
  passes: 150,
  heuristic: 1.36,
  viaLimit: 8,
  history: 3,
  increase: 1,
  refresh: 15,
}
const release: Phase = {
  passes: 220,
  heuristic: 1.34,
  viaLimit: 8,
  history: 4,
  initial: 25,
  increase: 1,
  reach: 0.9,
  spread: 0.08,
  release: 50,
  push: 2.5,
}
const resolve: Phase = {
  passes: 180,
  heuristic: 1.22,
  viaLimit: 12,
  history: 5,
  initial: 15,
  increase: 0.25,
  reach: 1,
  spread: 0.08,
  push: 2.5,
}
const gridSearch: Phase = {
  ...coarse,
  passes: 190,
  heuristic: 1.4,
  reach: 1.15,
  refresh: 19,
  spread: 0.03,
}
const gridRelease: Phase = {
  passes: 215,
  heuristic: 1.38,
  viaLimit: 10,
  history: 4,
  initial: 22,
  increase: 0.6,
  reach: 1.1,
  spread: 0.08,
  push: 2.2,
}

export function reserveFixed(grid: BoardGrid, board: BoardTrees): void {
  for (const trace of board.fixed)
    grid.reserveTrace(trace, board.treeByName.get(trace.connection_name!)!.id)
}

function reset(search: BranchSearch, board: BoardTrees, tight: boolean): void {
  search.history.fill(0)
  search.occupancy.fill(0)
  search.price.fill(1)
  search.grid.reset(board.padOwners, tight)
  reserveFixed(search.grid, board)
  for (const tree of board.trees) {
    search.mark(tree, 1)
    tree.retry = tree.routes.length !== tree.branches.length
  }
}

class Congestion {
  private readonly nearby: Uint32Array
  private readonly reach: number[]
  private readonly ring: number[]
  private readonly conflicts: number[] = []
  private pass = 0
  private releasing = false

  constructor(
    readonly search: BranchSearch,
    readonly phase: Phase,
  ) {
    const { grid } = search
    this.nearby = new Uint32Array(3 * grid.area)
    this.reach = grid.offsets(phase.reach ?? 0.82)
    this.ring = grid.offsets(grid.diameter + grid.step / 5)
  }

  private conflict(p: number): void {
    const { search, phase, nearby, reach, pass } = this
    const { history, price, grid } = search
    if (phase.spread !== undefined) {
      for (const off of reach) {
        const site = (p % grid.area) + off
        nearby[site] = nearby[site + grid.area] = pass + 1
        if (this.releasing)
          price[site] =
            price[site + grid.area] =
            price[site + grid.vias] =
              phase.spring ?? 0.25
      }
      for (const off of this.ring)
        history[p + off] += phase.history * phase.spread
      if (phase.push) this.conflicts.push(p)
    } else {
      for (const off of reach) {
        nearby[p + off] = pass + 1
        history[p + off] += (phase.history * 0.08) / reach.length
      }
    }
    history[p] += phase.history * (p >= grid.vias ? 3 : 1)
  }

  private inspect(tree: Tree): number {
    this.search.mark(tree, -1)
    tree.retry = false
    let count = 0
    for (const route of tree.routes) {
      route.retry = false
      for (const p of route.samples) {
        if (this.search.occupancy[p] <= 0) continue
        route.retry = tree.retry = true
        this.conflict(p)
        count++
      }
    }
    this.search.mark(tree, 1)
    return count
  }

  measure(trees: Tree[], pass: number): number {
    const { search, phase } = this
    this.pass = pass
    this.conflicts.length = 0
    const release = phase.release ?? Infinity
    this.releasing = (pass + 1) % release === 0
    if (pass % release === 0) search.price.fill(1)
    let count = 0
    for (const tree of trees) count += this.inspect(tree)
    // Periodically let nearby branches move too. Otherwise two conflicting
    // branches may be boxed in by a third, perfectly clear one.
    if (
      pass > 1 &&
      (pass % (phase.refresh ?? Infinity) === 0 || this.releasing)
    ) {
      for (const tree of trees) {
        for (const route of tree.routes) {
          if (route.samples.some((p) => this.nearby[p] >= pass - 1))
            tree.retry = route.retry = true
        }
      }
    }
    for (const p of this.conflicts) {
      for (const off of search.offsets[Math.floor(p / search.grid.area)])
        search.price[p + off] = phase.push!
    }
    return count
  }
}

function* negotiate({
  board,
  phase,
  search,
}: {
  board: BoardTrees
  phase: Phase
  search: BranchSearch
}): Generator<void, boolean> {
  const tight = phase.spread !== undefined
  reset(search, board, tight)
  search.viaLimit = phase.viaLimit
  search.heuristic = phase.heuristic
  const congestion = new Congestion(search, phase)
  let best = Infinity
  let checkpoint: BranchRoute[][] = []
  for (let pass = 0; pass < phase.passes; pass++) {
    search.penalty =
      (phase.initial ?? 2) +
      Math.min(pass, tight ? 70 : Infinity) * phase.increase
    for (const tree of board.trees) {
      if (!tree.retry) continue
      yield
      if (!search.route(tree)) return false
    }
    const count = congestion.measure(board.trees, pass)
    if (!count) return true
    if (count >= best) continue
    best = count
    checkpoint = board.trees.map((tree) => tree.routes.slice())
  }
  for (const [index, tree] of board.trees.entries())
    tree.routes = checkpoint[index]
  return false
}

export function* negotiateBranches({
  grid,
  board,
  hasEscapes,
}: {
  grid: BoardGrid
  board: BoardTrees
  hasEscapes: boolean
}): Generator<void, BranchSearch | null> {
  const search = new BranchSearch(grid)
  const phases = hasEscapes
    ? [gridSearch, gridRelease, resolve]
    : [coarse, release, resolve]
  for (const phase of phases) {
    if (yield* negotiate({ search, board, phase })) return search
  }
  return null
}

export function* shortenBranches(
  search: BranchSearch,
  board: BoardTrees,
): Generator<void, void, void> {
  reset(search, board, true)
  search.finishing = true
  search.heuristic = 1.14
  const counts = new Int16Array(search.grid.area)
  for (let round = 0; round < 2; round++) {
    let updated = false
    for (const tree of board.trees) {
      if (!tree.routes.length) continue
      if (search.shorten(tree, counts)) updated = true
      yield
    }
    if (!updated) break
  }
}
