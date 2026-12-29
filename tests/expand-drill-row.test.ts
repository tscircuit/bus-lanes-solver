import { expect, test } from "bun:test"
import { expandRows } from "../lib/corner-rows"
import { packageBank } from "../lib/route-bus-bank"
import type { SimpleRouteJson } from "../lib/types"

test("opening a routing channel moves the full drill row and keeps the pads fixed", () => {
  const input: SimpleRouteJson = {
    layerCount: 2,
    minTraceWidth: 0.1,
    minViaPadDiameter: 0.3,
    defaultObstacleMargin: 0.1,
    bounds: { minX: 0, minY: 0, maxX: 10, maxY: 10 },
    connections: ["a", "b"].map((name, i) => ({
      name,
      pointsToConnect: [
        { x: 8, y: 3 + 0.4 * i, layer: "top" },
        { x: 1, y: 1 + 0.4 * i, layer: "top" },
      ],
    })),
    obstacles: [],
  }
  const bank = packageBank(input)!
  const sites = [
    { x: 3, y: 3 },
    { x: 3, y: 3.4 },
  ]
  const approaches = bank.pins.map(({ to }, i) => [
    { x: to.x, y: to.y },
    sites[i],
  ])
  const group = [{ bank, sites, approaches }]
  const [moved] = expandRows(group, "x", 2, 1)!
  expect(moved.sites).toEqual([
    { x: 4, y: 3 },
    { x: 4, y: 3.4 },
  ])
  expect(moved.approaches[0]).toEqual([
    approaches[0][0],
    { x: 2, y: 2 },
    { x: 3, y: 2 },
    { x: 4, y: 3 },
  ])
  expect(expandRows(group, "y", 3.2, 1)).toBeUndefined()
  expect(expandRows(group, "x", 0.5, 1)).toBeUndefined()
  expect(sites[0]).toEqual({ x: 3, y: 3 })
})
