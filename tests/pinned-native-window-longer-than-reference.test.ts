import "bun-match-svg"
import { expect, test } from "bun:test"
import { getSvgFromGraphicsObject } from "graphics-debug"
import {
  BusLanesPipelineSolver,
  BusLanesSolver,
  type SimpleRouteJson,
} from "../lib"
import { length } from "../lib/geometry"
import { pairCouplingReports } from "../lib/pair-coupling"
import { expectCompletedRouting } from "./fixtures/expect-completed-routing"

test("an ordinary lane can exceed its paired reference inside the declared window", async () => {
  const connections = ["P", "N", "DATA"].map((name, i) => ({
    name,
    pointsToConnect: [-1, 1].map((side) => ({
      x: side * (i === 2 ? 6 : 4),
      y: i === 2 ? 0 : i * 0.8 - 0.4,
      layer: "top",
      pcb_port_id: `${name}_${side}`,
    })),
  }))
  const input: SimpleRouteJson = {
    layerCount: 4,
    minTraceWidth: 0.1,
    minTraceToPadEdgeClearance: 0.1,
    minViaPadDiameter: 0.3,
    minViaHoleDiameter: 0.1,
    allowViaInPad: true,
    bounds: { minX: -10, maxX: 10, minY: -5, maxY: 5 },
    connections,
    buses: [
      {
        busId: "DATA_BUS",
        connectionNames: ["P", "N", "DATA"],
        allowedLayers: ["inner1"],
        minLength: 8,
        maxLength: 16,
        maxLengthSkew: 8,
      },
    ],
    differentialPairs: [
      {
        connectionNames: ["P", "N"],
        traceGap: 0.1,
        lengthTolerance: 0.05,
        maxUncoupledLength: 5,
      },
    ],
    obstacles: connections.flatMap((connection) =>
      connection.pointsToConnect.map((point, side) => ({
        type: "rect",
        shape: "circle" as const,
        componentId: `U${side}`,
        center: { x: point.x, y: point.y },
        width: 0.4,
        height: 0.4,
        layers: ["top"],
        connectedTo: [connection.name, point.pcb_port_id],
      })),
    ),
  }
  const before = structuredClone(input)
  const solver = new BusLanesPipelineSolver(input, { maxRoutingTimeMs: 30000 })
  solver.solve()
  expectCompletedRouting(solver, before)
  expect(input).toEqual(before)
  for (const trace of solver.traces) {
    expect(
      trace.route.some(
        (point) => point.route_type === "wire" && point.layer === "inner1",
      ),
    ).toBe(true)
    expect(
      trace.route.filter((point) => point.route_type === "via"),
    ).toHaveLength(2)
  }
  expect(
    pairCouplingReports(input, solver.traces).every((pair) => pair.matched),
  ).toBe(true)
  const dataLength = length(
    solver.traces.find((trace) => trace.connection_name === "DATA")!.route,
  )
  const longestReference = Math.max(
    ...solver.traces
      .filter((trace) => trace.connection_name !== "DATA")
      .map((trace) => length(trace.route)),
  )
  expect(dataLength).toBeGreaterThan(longestReference)
  const graphics = new BusLanesSolver({
    ...solver.getOutput(),
    connections: [],
    buses: [],
    differentialPairs: [],
  }).visualize()
  graphics.title =
    "Complete: longer data lane within the original 8–16 mm window"
  await expect(getSvgFromGraphicsObject(graphics)).toMatchSvgSnapshot(
    import.meta.path,
  )
})
