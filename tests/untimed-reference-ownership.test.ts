import { expect, test } from "bun:test"
import { canPlanSurfaceAccess } from "../lib/plan-parallel-bus"
import type { SimpleRouteJson } from "../lib/types"

test("a measurement referencing another path cannot select the parallel planner", () => {
  const input: SimpleRouteJson = {
    layerCount: 2,
    minTraceWidth: 0.1,
    minTraceToPadEdgeClearance: 0.1,
    minViaPadDiameter: 0.3,
    minViaHoleDiameter: 0.2,
    bounds: { minX: -1, minY: -1, maxX: 6, maxY: 2 },
    obstacles: [],
    connections: ["D0", "D1"].map((name, y) => ({
      name,
      pointsToConnect: [
        { x: 0, y, layer: "top", pcb_port_id: name + "_in" },
        { x: 5, y, layer: "top", pcb_port_id: name + "_out" },
      ],
    })),
    buses: [
      {
        busId: "data",
        connectionNames: ["D0", "D1"],
        lengthMatchingPaths: [
          { connectionName: "D0", pcbPortIds: ["D0_in", "D1_out"] },
        ],
      },
    ],
  }
  expect(canPlanSurfaceAccess(input)).toBe(false)
})
