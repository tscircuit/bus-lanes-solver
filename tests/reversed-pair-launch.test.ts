import { expect, test } from "bun:test"
import { routeCoupledCarriers } from "../lib/route-coupled-carriers"
import { pairCouplingReports } from "../lib/pair-coupling"
import { traceLength } from "../lib/trace-length"
import type { SimpleRouteJson } from "../lib/types"

test("a clock pair can turn around between opposite pin orders without swapping polarity", () => {
  // Relative pad positions of the RK3566 module's channel A clock.
  const connections = ["P", "N"].map((name, i) => ({
    name,
    pointsToConnect: [
      { x: 0, y: -0.4 * i, layer: "top" },
      { x: -0.855, y: 11.135 + 0.8 * i, layer: "top" },
    ],
  }))
  const input: SimpleRouteJson = {
    connections,
    layerCount: 4,
    allowedLayers: ["inner1"],
    minTraceWidth: 0.11,
    minViaPadDiameter: 0.25,
    minViaHoleDiameter: 0.15,
    minViaEdgeToPadEdgeClearance: 0.15,
    defaultObstacleMargin: 0.1,
    allowViaInPad: true,
    bounds: { minX: -5, minY: -2, maxX: 5, maxY: 14 },
    obstacles: connections.flatMap(({ name, pointsToConnect }) =>
      pointsToConnect.map(({ x, y }) => ({
        componentId: "pad",
        center: { x, y },
        shape: "circle" as const,
        width: 0.25,
        height: 0.25,
        layers: ["top"],
        connectedTo: [name],
      })),
    ),
    differentialPairs: [
      {
        connectionNames: ["P", "N"],
        traceGap: 0.18,
        lengthTolerance: 0.13,
        maxUncoupledLength: 5,
      },
    ],
  }
  const router = routeCoupledCarriers(input, [])
  let step = router.next()
  while (!step.done) step = router.next()
  const paths = step.value
  expect(paths).toHaveLength(2)
  expect(pairCouplingReports(input, paths)[0].matched).toBe(true)
  for (const [i, { route }] of paths.entries()) {
    const [start, end] = connections[i].pointsToConnect
    expect(route[0]).toMatchObject(start)
    expect(route.at(-1)).toMatchObject(end)
    expect(route.filter((p) => p.route_type === "via")).toHaveLength(2)
  }
  expect(traceLength(input, paths[0])).toBeCloseTo(
    traceLength(input, paths[1]),
    6,
  )
})
