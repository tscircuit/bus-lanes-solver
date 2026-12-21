import { expect, test } from "bun:test"
import { BusLanesPipelineSolver } from "../lib"
import { canPlanSurfaceAccess } from "../lib/plan-parallel-bus"
import type { SimpleRouteJson } from "../lib/types"
import { expectCompletedRouting } from "./fixtures/expect-completed-routing"

test("untimed terminal paths keep their port order and leave ordinary pads for the next stage", () => {
  const connections = ["D0", "D1"].map((name, y) => ({
    name,
    pointsToConnect: [0, 5].map((x) => ({
      x,
      y,
      layer: "top",
      pcb_port_id: name + x,
    })),
  }))
  const input: SimpleRouteJson = {
    layerCount: 2,
    minTraceWidth: 0.1,
    minTraceToPadEdgeClearance: 0.1,
    minViaPadDiameter: 0.3,
    minViaHoleDiameter: 0.2,
    bounds: { minX: -2, minY: -2, maxX: 7, maxY: 5 },
    connections,
    buses: [
      {
        busId: "data",
        connectionNames: ["D0", "D1"],
        lengthMatchingPaths: [
          { connectionName: "D0", pcbPortIds: ["D05", "D00"] },
        ],
      },
    ],
    obstacles: ["D0", "D1", "ordinary"].flatMap((name, y) =>
      [0, 5].map((x) => ({
        type: "rect",
        width: 0.3,
        height: 0.3,
        layers: ["top"],
        center: { x, y },
        connectedTo: [name, name + 0, name + 5],
      })),
    ),
  }
  expect(canPlanSurfaceAccess(input)).toBe(true)
  const solver = new BusLanesPipelineSolver(input, {
    reserveEscapeSites: "auto",
  })
  solver.solve()
  expectCompletedRouting(solver, input)
  expect(solver.traces).toHaveLength(2)
  expect(
    solver.traces.find((t) => t.connection_name === "D0")?.connectsTo,
  ).toEqual(["D00", "D05"])
})
