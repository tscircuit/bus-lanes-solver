import { expect, test } from "bun:test"
import { BoardGrid } from "../lib/board-branches/board-grid"
import { branchTraces } from "../lib/board-branches/branch-traces"
import { collectTrees } from "../lib/board-branches/connection-trees"

test("a pad already reached along a straight branch stays a trace endpoint", () => {
  const points = [1, 2, 3].map((x) => ({
    x,
    y: 1,
    layer: "top",
    pcb_port_id: `pin_${x}`,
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
  const [start, middle, end] = points.map((point) => grid.cell(point))
  const path = Array.from({ length: end - start + 1 }, (_, i) => start + i)
  board.trees[0].routes = [
    { path, samples: path },
    { path: [middle], samples: [middle] },
  ]
  const traces = branchTraces(grid, board)
  expect(traces?.map((trace) => trace.route)).toEqual([
    [grid.wire(start), grid.wire(middle)],
    [grid.wire(middle), grid.wire(end)],
  ])
})
