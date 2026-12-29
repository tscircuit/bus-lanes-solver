import { expect, test } from "bun:test"
import { BoardGrid } from "../lib/board-branches/board-grid"
import { BranchSearch } from "../lib/board-branches/branch-search"
import type { Tree } from "../lib/board-branches/connection-trees"

test("a tree's recorded occupancy excludes neighbors and includes overlapping sibling branches", () => {
  const grid = new BoardGrid({
    bounds: { minX: 0, minY: 0, maxX: 4, maxY: 4 },
    layerCount: 2,
    minTraceWidth: 0.1,
    defaultObstacleMargin: 0.1,
    minViaPadDiameter: 0.3,
    connections: [],
    obstacles: [],
  })
  const search = new BranchSearch(grid)
  const tap = grid.cell({ x: 2, y: 2 })
  const tree: Tree = {
    id: 1,
    terminals: new Map(),
    fixed: new Map(),
    seed: [tap],
    branches: [],
    retry: true,
    routes: [
      { path: [tap, tap + 1], samples: [tap, tap + 1] },
      {
        path: [tap, tap + grid.area],
        samples: [tap, tap + grid.vias, tap + grid.area],
      },
    ],
  }
  const neighbor = {
    ...tree,
    id: 2,
    routes: [{ path: [tap - 1], samples: [tap - 1] }],
  }
  search.mark(neighbor, 1)
  // After shortening, an array can still require a second clearance check.
  search.finishing = true
  search.mark(tree, 1)
  search.finishing = false
  for (const route of tree.routes) {
    const total = route.samples.map((p) => search.occupancy[p])
    search.mark(tree, -1)
    const contribution = route.samples.map(
      (p, i) => total[i] - search.occupancy[p],
    )
    expect(Array.from(route.ownOccupancy!)).toEqual(contribution)
    search.mark(tree, 1)
  }
  search.mark(neighbor, -1)
  for (const route of tree.routes)
    expect(Array.from(route.ownOccupancy!)).toEqual(
      route.samples.map((p) => search.occupancy[p]),
    )
})
