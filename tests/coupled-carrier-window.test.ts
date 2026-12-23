import { expect, test } from "bun:test"
import {
  routeCoupledCarriers,
  type PairPaths,
} from "../lib/route-coupled-carriers"
import type { Obstacle, SimpleRouteJson } from "../lib/types"

function createWall({ x, top }: { x: number; top: number }): Obstacle {
  const bottom = -20
  return {
    type: "rect",
    layers: ["top", "bottom"],
    center: { x, y: (top + bottom) / 2 },
    width: 0.4,
    height: top - bottom,
    connectedTo: [],
  }
}

function routePair(obstacles: Obstacle[]): { paths: PairPaths; steps: number } {
  const names: [string, string] = ["clk+", "clk-"]
  const input: SimpleRouteJson = {
    layerCount: 2,
    minTraceWidth: 0.1,
    minTraceToPadEdgeClearance: 0.1,
    bounds: { minX: -20, maxX: 20, minY: -20, maxY: 20 },
    obstacles,
    connections: names.map((name, index) => ({
      name,
      pointsToConnect: [-2, 2].map((x) => ({
        x,
        y: index * 0.8,
        layer: "top",
      })),
    })),
    differentialPairs: [
      { connectionNames: names, lengthTolerance: 5, traceGap: 0.1 },
    ],
  }
  const routing = routeCoupledCarriers(input, [])
  let steps = 0
  let state = routing.next()
  while (!state.done) {
    steps++
    state = routing.next()
  }
  return { paths: state.value, steps }
}

test("a pair is searched for near its pads before the whole board is used", () => {
  const nearbyWall = createWall({ x: 0, top: 1.6 })
  const distantWall = createWall({ x: 15, top: 20 })
  expect(routePair([nearbyWall, distantWall])).toEqual(routePair([nearbyWall]))

  // This wall blocks the whole area around the pads, up to y = 2.84.
  const blockingWall = createWall({ x: 0, top: 6 })
  for (const { route } of routePair([blockingWall]).paths)
    expect(Math.max(...route.map((point) => point.y))).toBeGreaterThan(6)
})
