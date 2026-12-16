import { expect, test } from "bun:test"
import { getNextRoutingRequest } from "../lib/get-next-routing-request"
import type { SimpleRouteJson } from "../lib/types"

test("pending routing retains its own differential pair constraints and phase width", () => {
  const next = {
    connections: [
      {
        name: "DP",
        pointsToConnect: [
          { x: 0, y: 0, layer: "top" },
          { x: 4, y: 0, layer: "top" },
        ],
      },
      {
        name: "DM",
        pointsToConnect: [
          { x: 0, y: 1, layer: "top" },
          { x: 4, y: 1, layer: "top" },
        ],
      },
    ],
    buses: [
      {
        busId: "NEXT",
        connectionNames: ["DP", "DM"],
        allowedLayers: ["inner2"],
      },
    ],
    differentialPairs: [
      {
        connectionNames: ["DP", "DM"] as [string, string],
        lengthTolerance: 0.1,
        traceGap: 0.2,
        maxUncoupledLength: 2,
      },
    ],
    drcTolerances: { minTraceWidth: 0.106 },
  }
  const input: SimpleRouteJson = {
    layerCount: 4,
    minTraceWidth: 0.115,
    bounds: { minX: -5, maxX: 5, minY: -5, maxY: 5 },
    connections: [],
    obstacles: [],
    differentialPairs: [
      { connectionNames: ["OLD_P", "OLD_N"], lengthTolerance: 0.2 },
    ],
    pendingRoutingAccess: [next],
  }
  const original = structuredClone(input)
  const request = getNextRoutingRequest(input, { ownTraces: [], keepouts: [] })
  expect(request.differentialPairs).toEqual(next.differentialPairs)
  expect(request.minTraceWidth).toBe(0.106)
  expect(request.connections).toEqual(next.connections)
  expect(request.buses).toEqual(next.buses)
  expect(input).toEqual(original)
})
