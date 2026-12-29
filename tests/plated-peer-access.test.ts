import { expect, test } from "bun:test"
import { BoardGrid } from "../lib/board-branches/board-grid"
import { getContacts } from "../lib/surface-approaches"

test("a top pad with only a plated peer still needs an exit", () => {
  const pad = {
    type: "rect" as const,
    center: { x: 1, y: 1 },
    width: 0.4,
    height: 0.4,
    layers: ["top"],
    connectedTo: ["signal", "pin1"],
  }
  const grid = new BoardGrid({
    bounds: { minX: 0, minY: 0, maxX: 5, maxY: 5 },
    layerCount: 2,
    minTraceWidth: 0.1,
    defaultObstacleMargin: 0.1,
    minViaPadDiameter: 0.3,
    connections: [],
    obstacles: [
      pad,
      {
        ...pad,
        center: { x: 3, y: 2 },
        layers: ["top", "bottom"],
        connectedTo: ["signal", "pin2"],
      },
      { ...pad, center: { x: 2, y: 3 }, connectedTo: ["unused", "pin3"] },
    ],
  })
  const { pending, padOwners } = getContacts(grid.input, grid)
  expect(pending).toEqual([{ id: padOwners[0], start: grid.cell(pad.center) }])
})
