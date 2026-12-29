import { expect, test } from "bun:test"
import { BoardGrid } from "../lib/board-branches/board-grid"
import { branchTraces } from "../lib/board-branches/branch-traces"
import { collectTrees } from "../lib/board-branches/connection-trees"

test("a branch extending one leg of a chamfer stays on its original diagonal", () => {
  const points = [
    [1, 0],
    [1, 2],
    [3, 2],
  ].map(([x, y], index) => ({
    x,
    y,
    layer: "top",
    pcb_port_id: `pin_${index}`,
  }))
  const grid = new BoardGrid({
    bounds: { minX: 0, minY: 0, maxX: 4, maxY: 2 },
    layerCount: 2,
    minTraceWidth: 0.1,
    defaultObstacleMargin: 0.1,
    minViaPadDiameter: 0.3,
    connections: [{ name: "signal", pointsToConnect: points }],
    obstacles: points.map((center) => ({
      type: "rect",
      center,
      width: 0.4,
      height: 0.4,
      layers: ["top"],
      connectedTo: points.map((p) => p.pcb_port_id),
    })),
  })
  const board = collectTrees(grid, [])!
  const [start, end, tip] = points.map((point) => grid.cell(point))
  const corner = grid.cell({ x: 2, y: 1 })
  const main = [start, corner, end]
  const branch = [corner, tip]
  board.trees[0].routes = [
    { path: main, samples: main },
    { path: branch, samples: branch },
  ]
  const traces = branchTraces(grid, board)!
  const tap = traces[1].route[0]
  expect(tap).toEqual(traces[0].route[1])
  expect(tap.x - tap.y).toBeCloseTo(1)
})
