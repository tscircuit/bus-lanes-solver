import { expect, test } from "bun:test"
import { BoardGrid } from "../lib/board-branches/board-grid"

test("a refined track may follow a pad edge but cannot clip the corner diagonally", () => {
  const grid = new BoardGrid(
    {
      bounds: { minX: 0, minY: 0, maxX: 5, maxY: 5 },
      layerCount: 2,
      minTraceWidth: 0.1,
      defaultObstacleMargin: 0.1,
      minViaPadDiameter: 0.3,
      connections: [],
      obstacles: [
        { x: 3, y: 3 },
        { x: 0.519, y: 0.519 },
      ].map((center) => ({
        type: "rect",
        center,
        width: 1,
        height: 1,
        layers: ["top"],
        connectedTo: [],
      })),
    },
    { subdivide: true },
  )
  grid.checkTangents = true
  grid.reset([-1, -1], false)
  expect(grid.blocked[grid.cell({ x: 3.65, y: 3 })]).toBe(0)
  expect(grid.blocked[grid.cell({ x: 3.6, y: 3 })]).toBe(-1)
  // Both ends clear 0.15 mm. The midpoint passes within 0.14991 mm.
  expect(grid.blocked[grid.cell({ x: 1.1, y: 1.15 })]).toBe(-1)
  expect(grid.blocked[grid.cell({ x: 1.15, y: 1.1 })]).toBe(-1)
  expect(grid.blocked[grid.cell({ x: 1.15, y: 1.1, layer: "bottom" })]).toBe(0)
})
