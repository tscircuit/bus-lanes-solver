import { expect, test } from "bun:test"
import { BusLanesPipelineSolver, type SimpleRouteJson, type Wire } from "../lib"
import { getRoutingRequestKey } from "../lib/get-routing-request-key"

function wire(x: number, y: number): Wire {
  return { x, y, layer: "top", width: 0.1, route_type: "wire" }
}

test("a cached route cannot send one lane around the rest of the bus", () => {
  const input: SimpleRouteJson = {
    layerCount: 2,
    minTraceWidth: 0.1,
    bounds: { minX: -1, maxX: 11, minY: -1, maxY: 5 },
    obstacles: [],
    buses: [{ busId: "data", connectionNames: ["D0", "D1"] }],
    connections: ["D0", "D1"].map((name, y) => ({
      name,
      pointsToConnect: [wire(0, y), wire(10, y)],
    })),
  }
  input.plannedRoute = {
    requestKey: getRoutingRequestKey(input, {
      smoothTuning: true,
      denseSearch: true,
    }),
    traces: [
      {
        type: "pcb_trace",
        pcb_trace_id: "t0",
        connection_name: "D0",
        route: [wire(0, 0), wire(10, 0)],
      },
      {
        type: "pcb_trace",
        pcb_trace_id: "t1",
        connection_name: "D1",
        route: [wire(0, 1), wire(2, 3), wire(8, 3), wire(10, 1)],
      },
    ],
  }
  const solver = new BusLanesPipelineSolver(input)
  solver.solve()
  expect(solver.solved).toBe(false)
  expect(solver.failed).toBe(true)
  expect(solver.failureCode).toBe("bus_lane_violation")
  expect(solver.traces).toHaveLength(0)
  expect(() => solver.getOutput()).toThrow("no parallel lane corridor")
})
