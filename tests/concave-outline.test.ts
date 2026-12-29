import { expect, test } from "bun:test"
import { GridVisibilitySearch } from "../lib/grid-visibility"
import type { SimpleRouteJson } from "../lib/types"
import { VectorScene } from "../lib/vector-scene"

test("a notch can split an edge between two valid grid points", () => {
  const start = { x: 1, y: 1, layer: "top" }
  const end = { x: 2, y: 1, layer: "top" }
  const connection = { name: "signal", pointsToConnect: [start, end] }
  const input: SimpleRouteJson = {
    layerCount: 2,
    minTraceWidth: 0.1,
    bounds: { minX: 0, minY: 0, maxX: 3, maxY: 3 },
    outline: [
      { x: 0, y: 0 },
      { x: 1.4, y: 0 },
      { x: 1.4, y: 1.5 },
      { x: 1.6, y: 1.5 },
      { x: 1.6, y: 0 },
      { x: 3, y: 0 },
      { x: 3, y: 3 },
      { x: 0, y: 3 },
    ],
    obstacles: [],
    connections: [connection],
  }
  const scene = new VectorScene(input, connection, 0.1, [])
  const search = new GridVisibilitySearch(scene, start, end, [], 4, undefined, {
    step: 1,
  })
  const grid = search.getRoutingAccess()
  const right = grid.neighbors.find(({ dx, dy }) => dx === 1 && dy === 0)
  if (!right) throw Error("Grid has no horizontal edge")
  const id = grid.nx + 1
  expect(grid.isBlocked(id)).toBe(false)
  expect(grid.isBlocked(id + 1)).toBe(false)
  expect(grid.hardEdgeIsClear(id, right)).toBe(false)
})
