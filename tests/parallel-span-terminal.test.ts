import { expect, test } from "bun:test"
import { routeParallelSpan } from "../lib/route-parallel-span"
import type { SimpleRouteJson } from "../lib/types"

test("a pad near a half step remains reachable from its own terminal", () => {
  // SRJ13-40 stores this connector pin and pad at equivalent positions.
  const input: SimpleRouteJson = {
    layerCount: 2,
    minTraceWidth: 0.1,
    minViaPadDiameter: 0.3,
    minViaHoleDiameter: 0.15,
    defaultObstacleMargin: 0.1,
    bounds: { minX: 0, maxX: 12, minY: 0, maxY: 12 },
    buses: [{ busId: "data", connectionNames: ["D0", "D1"] }],
    connections: [
      {
        name: "D0",
        pointsToConnect: [
          { x: 8.049999999999999, y: 1, layer: "top", pcb_port_id: "pin1" },
          { x: 8, y: 11, layer: "top" },
        ],
      },
      {
        name: "D1",
        pointsToConnect: [
          { x: 9, y: 1, layer: "top" },
          { x: 9, y: 11, layer: "top" },
        ],
      },
    ],
    obstacles: [
      {
        type: "rect",
        center: { x: 8.05, y: 1 },
        width: 0.6,
        height: 0.6,
        layers: ["top"],
        connectedTo: ["pin1"],
      },
    ],
  }
  const span = Array.from(routeParallelSpan(input)).find(Boolean)
  expect(span).toHaveLength(2)
  input.obstacles[0].connectedTo = ["another_pin"]
  expect(Array.from(routeParallelSpan(input)).some(Boolean)).toBe(false)
})
