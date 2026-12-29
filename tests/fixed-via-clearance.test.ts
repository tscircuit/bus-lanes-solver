import { expect, test } from "bun:test"
import { BoardGrid } from "../lib/board-branches/board-grid"

test("fixed vias leave tangent tracks open and block a diagonal through the clearance circle", () => {
  const grid = new BoardGrid({
    bounds: { minX: 0, minY: 0, maxX: 5, maxY: 5 },
    obstacles: [],
    connections: [],
    layerCount: 2,
    minTraceWidth: 0.1,
    defaultObstacleMargin: 0.1,
    minViaPadDiameter: 0.3,
  })
  grid.checkTangents = true
  for (const center of [
    { x: 1, y: 1 },
    { x: 3.36, y: 2.94 },
  ]) {
    grid.reserveTrace(
      {
        type: "pcb_trace",
        pcb_trace_id: "fixed",
        connection_name: "supply",
        route: [
          {
            route_type: "via",
            ...center,
            from_layer: "top",
            to_layer: "bottom",
            via_diameter: 0.3,
            via_hole_diameter: 0.2,
            layers: ["top", "bottom"],
          },
        ],
      },
      1,
    )
  }
  expect(grid.blocked[grid.cell({ x: 1.3, y: 1 })]).toBe(0)
  expect(grid.blocked[grid.cell({ x: 1.2, y: 1 })]).toBe(1)
  // The endpoints clear 0.3 mm. Their diagonal passes within 0.297 mm.
  expect(grid.blocked[grid.cell({ x: 3.1, y: 3.1 })]).toBe(1)
  expect(grid.blocked[grid.cell({ x: 3.2, y: 3.2 })]).toBe(1)
})
