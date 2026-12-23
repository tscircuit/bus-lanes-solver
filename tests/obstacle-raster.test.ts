import { expect, test } from "bun:test"
import { GridVisibilitySearch } from "../lib/grid-visibility"
import type { SimpleRouteJson } from "../lib/types"
import { copperTooClose, fixedCopper, VectorScene } from "../lib/vector-scene"

test("rasterized rectangle sides and corners match continuous clearance", () => {
  const start = { x: -1, y: 0, layer: "top" }
  const end = { x: 1, y: 0, layer: "top" }
  const connection = { name: "signal", pointsToConnect: [start, end] }
  const input: SimpleRouteJson = {
    layerCount: 2,
    minTraceWidth: 0.1,
    minTraceToPadEdgeClearance: 0.15,
    bounds: { minX: -1.5, minY: -1, maxX: 1.5, maxY: 1 },
    obstacles: [
      {
        type: "rect",
        center: { x: 0, y: 0 },
        width: 0.5,
        height: 0.6,
        layers: ["top"],
        connectedTo: [],
      },
    ],
    connections: [connection],
  }
  const scene = new VectorScene(input, connection, 0.1, fixedCopper(input))
  const search = new GridVisibilitySearch(scene, start, end)
  const grid = search.getRoutingAccess()
  expect(scene.copper).toHaveLength(1)
  for (let id = 0; id < grid.cellCount; id++) {
    const point = grid.point(id)
    const blocked = copperTooClose(
      point,
      point,
      scene.copper[0],
      scene.margin - 1e-8,
    )
    expect(grid.isBlocked(id)).toBe(blocked)
  }
})
