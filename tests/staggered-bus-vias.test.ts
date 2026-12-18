import { expect, test } from "bun:test"
import { busLaneViolation } from "../lib/bus-lane-violation"
import type { SimpleRouteJson, Trace, Wire } from "../lib/types"

function wire(x: number, y: number, layer = "top"): Wire {
  return { route_type: "wire", x, y, width: 0.1, layer }
}

function lane(y: number, landingX: number): Trace {
  return {
    type: "pcb_trace",
    pcb_trace_id: `lane${y}`,
    connection_name: `D${y}`,
    route: [
      wire(0, y),
      wire(1, y),
      { route_type: "via", x: 1, y, from_layer: "top", to_layer: "bottom" },
      wire(1, y, "bottom"),
      wire(landingX, y, "bottom"),
      {
        route_type: "via",
        x: landingX,
        y,
        from_layer: "bottom",
        to_layer: "top",
      },
      wire(landingX, y),
      wire(10, y),
    ],
  }
}

test("parallel carriers still have to change layers in a common row", () => {
  const input: SimpleRouteJson = {
    layerCount: 2,
    minTraceWidth: 0.1,
    bounds: { minX: -1, maxX: 11, minY: -1, maxY: 4 },
    obstacles: [],
    buses: [{ busId: "data", connectionNames: ["D0", "D1", "D2"] }],
    connections: [0, 1, 2].map((y) => ({
      name: `D${y}`,
      pointsToConnect: [wire(0, y), wire(10, y)],
    })),
  }
  expect(
    busLaneViolation(input, [lane(0, 9), lane(1, 9), lane(2, 9)]),
  ).toBeUndefined()
  expect(
    busLaneViolation(input, [lane(0, 9), lane(1, 8), lane(2, 7)]),
  ).toContain("no parallel lane corridor")
})
