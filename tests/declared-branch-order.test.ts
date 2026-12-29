import { expect, test } from "bun:test"
import { BoardGrid } from "../lib/board-branches/board-grid"
import { collectTrees, spanTree } from "../lib/board-branches/connection-trees"
import type { Trace } from "../lib/types"

test("changing the placement order of fixed pairs keeps the same starting branch", () => {
  const points = [1, 2, 3, 4].map((x) => ({
    x,
    y: 1,
    layer: "top",
    pcb_port_id: "p" + x,
  }))
  const pairs = [
    { name: "left", pointsToConnect: points.slice(0, 2) },
    { name: "right", pointsToConnect: points.slice(2) },
  ]
  for (const order of [pairs, pairs.toReversed()]) {
    const grid = new BoardGrid({
      bounds: { minX: 0, minY: 0, maxX: 5, maxY: 2 },
      layerCount: 2,
      minTraceWidth: 0.1,
      defaultObstacleMargin: 0.1,
      minViaPadDiameter: 0.3,
      connections: [...order, { name: "rail", pointsToConnect: points }],
      obstacles: points.map((center) => ({
        type: "rect",
        center,
        width: 0.4,
        height: 0.4,
        layers: ["top"],
        connectedTo: points.map((p) => p.pcb_port_id),
      })),
    })
    const fixed = order.map(
      ({ name, pointsToConnect }): Trace => ({
        type: "pcb_trace",
        pcb_trace_id: name,
        connection_name: name,
        route: pointsToConnect.map((p) => grid.wire(grid.cell(p))),
      }),
    )
    const [tree] = collectTrees(grid, fixed)!.trees
    spanTree(tree, grid)
    expect(tree.seed).toEqual(points.slice(0, 2).map((p) => grid.cell(p)))
    expect(tree.branches).toHaveLength(1)
  }
})
