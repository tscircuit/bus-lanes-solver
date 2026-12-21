import { expect, test } from "bun:test"
import { BoardGrid } from "../lib/board-branches/board-grid"
import { collectTrees } from "../lib/board-branches/connection-trees"
import { blockedPackages } from "../lib/board-branches/forced-grid-exits"
import { reservePackageExits } from "../lib/board-branches/reserve-package-exits"
import type { Obstacle, SimpleRouteJson } from "../lib/types"

test("an array on a large board can drill between coarse grid sites", () => {
  const pointsToConnect = [
    { x: 0, y: 0, layer: "top", pcb_port_id: "ball" },
    { x: 12, y: 0, layer: "top", pcb_port_id: "connector" },
  ]
  const balls = [
    { x: 0, y: 0 },
    { x: -0.8, y: 0 },
    { x: 0, y: 0.8 },
    { x: -0.8, y: 0.8 },
  ]
  const input: SimpleRouteJson = {
    bounds: { minX: -30, maxX: 30, minY: -30, maxY: 30 },
    layerCount: 2,
    minTraceWidth: 0.1,
    defaultObstacleMargin: 0.1,
    minViaPadDiameter: 0.3,
    minViaHoleDiameter: 0.15,
    connections: [{ name: "signal", pointsToConnect }],
    obstacles: [
      ...balls.map(
        (center, i): Obstacle => ({
          type: "rect",
          shape: "circle",
          center,
          componentId: "array",
          width: 0.4,
          height: 0.4,
          layers: ["top"],
          connectedTo: i === 0 ? ["ball", "connector"] : [],
        }),
      ),
      // The only opening in the bottom copper is 0.5 mm across.
      wall({ x: -14.85, y: 0, width: 30.3, height: 60 }),
      wall({ x: 15.4, y: 0, width: 29.2, height: 60 }),
      wall({ x: 0.55, y: 15.125, width: 0.5, height: 29.75 }),
      wall({ x: 0.55, y: -15.125, width: 0.5, height: 29.75 }),
    ],
  }
  expect(BoardGrid.canSubdivide(input)).toBe(false)
  const grid = new BoardGrid(input)
  const board = collectTrees(grid, [])!
  grid.reset(board.padOwners, false)
  expect(blockedPackages(grid, board)).toEqual(new Set(["array"]))
  const exits = reservePackageExits({ grid, board, componentId: "array" })
  let result = exits.next()
  while (!result.done) result = exits.next()
  expect(result.value).toBe(true)
  expect(board.fixed).toHaveLength(1)
  const { route } = board.fixed[0]
  expect(route.find((p) => p.route_type === "via")).toMatchObject({
    x: 0.55,
    y: 0,
    via_diameter: 0.3,
    via_hole_diameter: 0.15,
  })
  expect(route.at(-1)).toMatchObject({ layer: "bottom", width: 0.1 })
})

function wall({
  x,
  y,
  width,
  height,
}: {
  x: number
  y: number
  width: number
  height: number
}): Obstacle {
  return {
    type: "rect",
    center: { x, y },
    width,
    height,
    layers: ["bottom"],
    connectedTo: [],
  }
}
