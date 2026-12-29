import { expect, test } from "bun:test"
import { BoardGrid } from "../lib/board-branches/board-grid"
import { getContacts } from "../lib/surface-approaches"
import type { SimpleRouteJson } from "../lib/types"

test("a routed pad outside the package grid cannot hide a pending local pad", () => {
  const local = { x: 1, y: 1 }
  const peer = { x: 8, y: 3 }
  const bus = [
    { x: 6.1, y: 0.9, layer: "top" },
    { x: 8, y: 0.9, layer: "top" },
  ]
  const input: SimpleRouteJson = {
    bounds: { minX: 0, minY: 0, maxX: 10, maxY: 5 },
    layerCount: 2,
    minTraceWidth: 0.1,
    defaultObstacleMargin: 0.1,
    minViaPadDiameter: 0.3,
    connections: [{ name: "lane", pointsToConnect: bus }],
    obstacles: [local, peer, ...bus].map((center, i) => ({
      type: "rect",
      center,
      width: 0.4,
      height: 0.4,
      layers: ["top"],
      connectedTo: [i < 2 ? "signal" : "lane", "pin" + i],
    })),
  }
  const grid = new BoardGrid({ ...input, bounds: { ...input.bounds, maxX: 5 } })
  // A flattened cell index alone cannot distinguish these two locations.
  expect(grid.cell(bus[0])).toBe(grid.cell(local))
  const { pending, padOwners } = getContacts(input, grid)
  expect(pending).toEqual([{ id: padOwners[0], start: grid.cell(local) }])
})
