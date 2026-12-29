import { expect, test } from "bun:test"
import { busLaneViolation } from "../lib/bus-lane-violation"
import type { SimpleRouteJson, Trace, Wire } from "../lib/types"

function wire(x: number, y: number): Wire {
  return { x, y, route_type: "wire", layer: "top", width: 0.1 }
}

test("different bend positions cannot split a bus between offset pin rows", () => {
  const names = ["D0", "D1"]
  const input: SimpleRouteJson = {
    layerCount: 2,
    minTraceWidth: 0.1,
    bounds: { minX: -1, maxX: 11, minY: -1, maxY: 6 },
    obstacles: [],
    buses: [{ busId: "data", connectionNames: names }],
    connections: names.map((name, y) => ({
      name,
      pointsToConnect: [wire(0, y), wire(10, y + 4)],
    })),
  }
  // Both paths stay between their own pins, but one turns 6 mm earlier.
  const traces: Trace[] = [
    {
      type: "pcb_trace",
      pcb_trace_id: "t0",
      connection_name: "D0",
      route: [wire(0, 0), wire(6, 0), wire(10, 4)],
    },
    {
      type: "pcb_trace",
      pcb_trace_id: "t1",
      connection_name: "D1",
      route: [wire(0, 1), wire(4, 5), wire(10, 5)],
    },
  ]
  expect(busLaneViolation(input, traces)).toContain("no parallel lane corridor")
})
