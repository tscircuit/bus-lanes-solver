import { GridHeap } from "../grid-heap"
import type { BoardGrid, Cell, NetId } from "./board-grid"
import type { Branch, BranchRoute, Tree } from "./connection-trees"

const BEND_COST = 1.75
const DIAGONAL_COST = 1.414213562

// The tree and search stamps allow successive branches to reuse the same
// workspace without clearing a board-sized array for each terminal.
export class BranchSearch {
  readonly occupancy: Int32Array
  readonly history: Float32Array
  readonly price: Float32Array
  readonly offsets: number[][]
  readonly drillOffsets: number[]
  private readonly tree: Uint32Array
  private readonly drills: Uint32Array
  private readonly previous: Int32Array
  private readonly seen: Int32Array
  private readonly distance: Float64Array
  private readonly viaCount: Uint8Array
  private readonly heap: GridHeap
  private readonly directions: number[]
  private treeId = 0
  private searchId = 0
  remainingExpansions = Infinity
  penalty = 0
  heuristic = 1
  viaLimit = 0
  closedSet = false
  finishing = false

  constructor(readonly grid: BoardGrid) {
    const { width, area, vias, step, diameter, clearance } = grid
    this.history = new Float32Array(3 * area)
    this.price = new Float32Array(3 * area)
    this.occupancy = new Int32Array(3 * area)
    this.tree = new Uint32Array(3 * area)
    this.drills = new Uint32Array(area)
    this.previous = new Int32Array(vias)
    this.seen = new Int32Array(vias)
    this.distance = new Float64Array(vias)
    this.viaCount = new Uint8Array(vias)
    this.heap = new GridHeap(vias)
    this.directions = [
      1,
      width,
      -1,
      -width,
      1 + width,
      width - 1,
      -width - 1,
      1 - width,
    ]
    const wire = grid.offsets(clearance + step)
    const mixed = grid.offsets(clearance + (diameter + step) / 2)
    this.drillOffsets = grid.offsets(clearance + diameter)
    this.offsets = [
      wire.concat(mixed.map((d) => d + vias)),
      wire.concat(mixed.map((d) => d + area)),
      this.drillOffsets.concat(
        mixed.map((d) => d - area),
        mixed.map((d) => d - vias),
      ),
    ]
  }

  startTree(seed: Cell[]): void {
    this.treeId++
    this.attach(seed)
  }

  attach(cells: Cell[]): void {
    for (const cell of cells) this.tree[cell] = this.treeId
  }

  mark(tree: Tree, change: number): void {
    const { area } = this.grid
    for (const route of tree.routes) {
      for (const cell of route.samples) {
        for (const offset of this.offsets[Math.floor(cell / area)])
          this.occupancy[cell + offset] += change
      }
    }
  }

  private drillConflict(route: BranchRoute): boolean {
    const { vias } = this.grid
    return route.samples.some(
      (p) => p >= vias && this.drills[p - vias] === this.treeId,
    )
  }

  private accept(route: BranchRoute): void {
    this.attach(route.path)
    const { vias } = this.grid
    for (const p of route.samples) {
      if (p < vias) continue
      for (const offset of this.drillOffsets)
        this.drills[p - vias + offset] = this.treeId
    }
  }

  private backtrack(end: Cell): BranchRoute {
    const path: Cell[] = []
    const samples: Cell[] = []
    const { area, vias } = this.grid
    for (let j = end; j >= 0; j = this.previous[j]) {
      const prev = path.at(-1)
      path.push(j)
      samples.push(j)
      if (prev !== undefined && Math.abs(prev - j) === area)
        samples.push((j % area) + vias)
    }
    return { path, samples }
  }

  private get viaCost(): number {
    return this.finishing ? 45 : 25
  }

  // Shared branches may overlap on the surface, but the pad owner also
  // owns the drill reservations. Hide the other drills for this walk.
  private find(branch: Branch, owner: NetId): BranchRoute | undefined {
    const cells = branch.siblingKeepout
    if (!cells) return this.walk(branch, owner)
    for (const cell of cells) this.grid.blocked[cell] = -1
    try {
      return this.walk(branch, owner)
    } finally {
      for (const cell of cells) this.grid.blocked[cell] = owner
    }
  }

  private walk(
    { start, target, escape }: Branch,
    owner: NetId,
  ): BranchRoute | undefined {
    const {
      grid,
      heap,
      distance,
      seen,
      viaCount,
      previous,
      tree,
      history,
      occupancy,
      price,
      directions,
    } = this
    const { area, vias, blocked } = grid
    if (blocked[start] && blocked[start] !== owner) return
    const targetX = grid.x(target)
    const targetY = grid.y(target)
    const stamp = ++this.searchId
    const viaCost = this.viaCost
    heap.clear()
    heap.push(start, 0, 0)
    previous[start] = -1
    distance[start] = 0
    seen[start] = stamp
    viaCount[start] = 0
    const limit = Math.min(2 * vias, this.remainingExpansions)
    let budget = limit
    while (heap.length && budget-- > 0) {
      heap.pop()
      const i = heap.id
      // A negative stamp closes an expanded cell for this surface search.
      if (this.closedSet) seen[i] = -stamp
      if (escape ? i >= area : tree[i] === this.treeId) {
        this.remainingExpansions -= limit - budget
        return this.backtrack(i)
      }
      const before = previous[i]
      const direction = i - before
      const site = i % area
      for (let n = 0; n <= directions.length; n++) {
        const via = n === directions.length
        if (via && !escape && viaCount[i] >= this.viaLimit) continue
        let j: number
        let cost: number
        if (via) {
          if (blocked[site + vias] || this.drills[site] === this.treeId)
            continue
          j = i < area ? i + area : i - area
          cost = escape ? 0 : viaCost
        } else {
          j = i + directions[n]
          cost = n >= 4 ? DIAGONAL_COST : 1
        }
        if (
          (this.closedSet && seen[j] === -stamp) ||
          j === before ||
          (blocked[j] && blocked[j] !== owner)
        )
          continue
        if (this.finishing && (occupancy[j] || (via && occupancy[site + vias])))
          continue
        cost += heap.g
        if (
          !via &&
          before >= 0 &&
          direction !== directions[n] &&
          Math.abs(direction) !== area
        )
          cost += BEND_COST
        if (seen[j] === stamp && distance[j] <= cost) continue
        if (via) {
          const hole = site + vias
          cost +=
            history[hole] +
            (occupancy[hole] > 0 ? this.penalty * 3 * price[hole] : 0)
        }
        cost += history[j] + (occupancy[j] > 0 ? this.penalty * price[j] : 0)
        if (seen[j] === stamp && distance[j] <= cost) continue
        seen[j] = stamp
        distance[j] = cost
        previous[j] = i
        viaCount[j] = viaCount[i] + Number(via)
        const dx = Math.abs(grid.x(j) - targetX)
        const dy = Math.abs(grid.y(j) - targetY)
        const estimate = escape
          ? 0
          : Math.max(dx, dy) + 0.414213562 * Math.min(dx, dy)
        heap.push(j, cost, cost + this.heuristic * estimate)
      }
    }
  }

  route(tree: Tree): boolean {
    this.mark(tree, -1)
    this.startTree(tree.seed)
    for (const [index, branch] of tree.branches.entries()) {
      let route = tree.routes[index]
      if (
        !route ||
        route.retry ||
        this.tree[route.path[0]] !== this.treeId ||
        this.drillConflict(route)
      ) {
        if (tree.separateEnds) this.startTree([branch.target])
        const fresh = this.find(branch, tree.id)
        if (!fresh) return false
        route = fresh
        tree.routes[index] = route
      }
      this.accept(route)
      this.attach(branch.attached)
    }
    this.mark(tree, 1)
    return true
  }

  private cost({ path }: BranchRoute): number {
    let value = 0
    for (let i = 1; i < path.length; i++) {
      const dir = path[i] - path[i - 1]
      if (Math.abs(dir) === this.grid.area) value += this.viaCost
      else
        value +=
          Math.abs(dir) === 1 || Math.abs(dir) === this.grid.width
            ? 1
            : Math.SQRT2
      if (i > 1 && dir !== path[i - 1] - path[i - 2]) value += BEND_COST
    }
    return value
  }

  private countDrills(
    { samples }: BranchRoute,
    { counts, change }: { counts: Int16Array; change: number },
  ): void {
    const { vias } = this.grid
    for (const p of samples) {
      if (p < vias) continue
      for (const off of this.drillOffsets) {
        const site = p - vias + off
        counts[site] += change
        this.drills[site] = counts[site] > 0 ? this.treeId : 0
      }
    }
  }

  // A cheaper branch must leave every existing tap connected. Keep all
  // other drill sites occupied and never add a via during this pass.
  shorten(tree: Tree, counts: Int16Array): boolean {
    this.mark(tree, -1)
    this.startTree(tree.seed)
    const taps = new Set(tree.routes.map((route) => route.path[0]))
    counts.fill(0)
    for (const route of tree.routes)
      this.countDrills(route, { counts, change: 1 })
    let changed = false
    for (const [i, branch] of tree.branches.entries()) {
      const route = tree.routes[i]
      const hasTap = route.path.some(
        (cell, j) => j > 0 && taps.has(cell) && cell !== branch.start,
      )
      if (route.path.length > 1 && !hasTap) {
        this.countDrills(route, { counts, change: -1 })
        this.viaLimit = route.samples.length - route.path.length
        if (tree.separateEnds) this.startTree([branch.target])
        const fresh = this.find(branch, tree.id)
        if (fresh && this.cost(fresh) < this.cost(route) - 1e-5) {
          tree.routes[i] = fresh
          changed = true
        }
        this.countDrills(tree.routes[i], { counts, change: 1 })
      }
      this.attach(tree.routes[i].path)
      this.attach(branch.attached)
    }
    this.mark(tree, 1)
    return changed
  }
}
