import { expect, test } from "bun:test"
import { BoardGrid } from "../lib/board-branches/board-grid"
import { BranchSearch } from "../lib/board-branches/branch-search"
import { branchTraces } from "../lib/board-branches/branch-traces"
import { collectTrees, spanTree } from "../lib/board-branches/connection-trees"
import { reserveForcedExits } from "../lib/board-branches/forced-grid-exits"
import { reserveFixed } from "../lib/board-branches/negotiate-branches"
import type { Trace } from "../lib/types"

test("a branch can reach its bus through an existing drill without requesting either via again", () => {
  const a = { x: 1, y: 1, layer: "top", pcb_port_id: "a" }
  const b = { x: 5, y: 1, layer: "top", pcb_port_id: "b" }
  const c = { x: 2, y: 2, layer: "top", pcb_port_id: "c" }
  const grid = new BoardGrid(
    {
      bounds: { minX: 0, minY: 0, maxX: 6, maxY: 3 },
      layerCount: 2,
      minTraceWidth: 0.1,
      defaultObstacleMargin: 0.1,
      minViaPadDiameter: 0.3,
      connections: [
        { name: "bus", pointsToConnect: [a, b] },
        { name: "branch", pointsToConnect: [a, c] },
      ],
      obstacles: [a, b, c].map((center) => ({
        type: "rect",
        center,
        width: 0.4,
        height: 0.4,
        layers: ["top"],
        connectedTo: ["a", "b", "c"],
      })),
    },
    { subdivide: true },
  )
  const via = {
    route_type: "via" as const,
    x: 2,
    y: 1,
    from_layer: "top",
    to_layer: "bottom",
    via_diameter: 0.3,
    via_hole_diameter: 0.15,
    layers: ["top", "bottom"],
  }
  const trace: Trace = {
    type: "pcb_trace",
    pcb_trace_id: "lane",
    connection_name: "bus",
    route: [
      grid.wire(grid.cell(a)),
      grid.wire(grid.cell(via)),
      via,
      grid.wire(grid.cell(via) + grid.area),
      grid.wire(grid.cell({ x: 4, y: 1 }) + grid.area),
      { ...via, x: 4, from_layer: "bottom", to_layer: "top" },
      grid.wire(grid.cell({ x: 4, y: 1 })),
      grid.wire(grid.cell(b)),
    ],
  }
  const board = collectTrees(grid, [trace])!
  grid.reset(board.padOwners, false)
  reserveFixed(grid, board)
  reserveForcedExits(grid, board)
  const tree = board.trees[0]
  spanTree(tree, grid)
  expect(tree.branches).toHaveLength(1)
  expect(tree.branches[0]).toMatchObject({
    start: grid.cell(c),
    target: grid.cell(via),
  })
  expect(tree.seed).toContain(grid.cell(via) + grid.area)
  const search = new BranchSearch(grid)
  expect(search.route(tree)).toBe(true)
  const routes = branchTraces(grid, board)!
  expect(routes).toHaveLength(2)
  expect(routes[0]).toBe(trace)
  expect(routes[1].route).toEqual([
    grid.wire(grid.cell(via)),
    grid.wire(grid.cell(c)),
  ])
})
