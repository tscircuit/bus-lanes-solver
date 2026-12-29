import { expect, test } from "bun:test"
import { BoardGrid } from "../lib/board-branches/board-grid"
import { collectTrees } from "../lib/board-branches/connection-trees"
import {
  needsFinerEscapes,
  reserveForcedExits,
} from "../lib/board-branches/forced-grid-exits"
import type { Obstacle, SimpleRouteJson } from "../lib/types"

function wall(x: number, y: number, width: number, height: number): Obstacle {
  return {
    type: "rect",
    center: { x, y },
    width,
    height,
    layers: ["bottom"],
    connectedTo: [],
  }
}

test("a half-step opening accepts a full-width escape with the requested drill", () => {
  // A 0.5 mm window fits one 0.3 mm via and 0.1 mm clearance on each side.
  const pointsToConnect = [
    { x: 0, y: 0, layer: "top", pcb_port_id: "a" },
    { x: -0.8, y: 0, layer: "top", pcb_port_id: "b" },
  ]
  const input: SimpleRouteJson = {
    bounds: { minX: -1, minY: -1, maxX: 1, maxY: 1 },
    layerCount: 2,
    minTraceWidth: 0.1,
    defaultObstacleMargin: 0.1,
    minViaPadDiameter: 0.3,
    minViaHoleDiameter: 0.15,
    connections: [{ name: "signal", pointsToConnect }],
    obstacles: [
      {
        type: "rect",
        shape: "circle",
        center: { x: 0, y: 0 },
        width: 0.4,
        height: 0.4,
        layers: ["top"],
        connectedTo: ["a", "b"],
      },
      wall(-0.35, 0, 1.3, 2),
      wall(0.9, 0, 0.2, 2),
      wall(0.55, 0.625, 0.5, 0.75),
      wall(0.55, -0.625, 0.5, 0.75),
    ],
  }
  const coarse = new BoardGrid(input)
  const board = collectTrees(coarse, [])!
  coarse.reset(board.padOwners, false)
  expect(needsFinerEscapes(coarse, board)).toBe(true)
  const fine = new BoardGrid(input, { subdivide: true })
  const refined = collectTrees(fine, [])!
  fine.reset(refined.padOwners, false)
  reserveForcedExits(fine, refined)
  expect(refined.fixed).toHaveLength(1)
  const { route } = refined.fixed[0]
  expect(route.find((p) => p.route_type === "via")).toMatchObject({
    x: 0.55,
    y: 0,
    via_diameter: 0.3,
    via_hole_diameter: 0.15,
  })
  for (const point of route)
    if (point.route_type === "wire") expect(point.width).toBe(0.1)
})
