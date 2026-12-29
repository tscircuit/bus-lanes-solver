import "bun-match-svg"
import { expect, test } from "bun:test"
import { getSvgFromGraphicsObject } from "graphics-debug"
import {
  BusLanesPipelineSolver,
  BusLanesSolver,
  type SimpleRouteJson,
} from "../../lib"
import { expectCompletedRouting } from "../fixtures/expect-completed-routing"

// Core's autorouter-bus-lanes.test.tsx. The second receiver is 1 mm closer.
test("the shorter lane can tune to the declared skew on one layer", async (): Promise<void> => {
  const input: SimpleRouteJson = {
    bounds: { minX: -7, maxX: 7, minY: -5, maxY: 5 },
    layerCount: 2,
    minTraceWidth: 0.15,
    allowedLayers: ["top"],
    obstacles: [],
    connections: [
      {
        name: "DATA0",
        pointsToConnect: [
          { x: -3.49, y: -2, layer: "top" },
          { x: 3.49, y: -2, layer: "top" },
        ],
      },
      {
        name: "DATA1",
        pointsToConnect: [
          { x: -3.49, y: 2, layer: "top" },
          { x: 2.49, y: 2, layer: "top" },
        ],
      },
    ],
    buses: [
      {
        busId: "DATA",
        connectionNames: ["DATA0", "DATA1"],
        maxLengthSkew: 0.5,
      },
    ],
  }
  const solver = new BusLanesPipelineSolver(input)
  solver.solve()
  expect(solver.error).toBeNull()
  expectCompletedRouting(solver, input)
  for (const trace of solver.traces) {
    expect(
      trace.route.every((p) => p.route_type === "wire" && p.layer === "top"),
    ).toBe(true)
  }
  const graphics = new BusLanesSolver(solver.getOutput()).visualize()
  await expect(
    getSvgFromGraphicsObject(graphics, {
      includeTextLabels: false,
      backgroundColor: "white",
    }),
  ).toMatchSvgSnapshot(import.meta.path)
})
