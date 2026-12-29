import { expect, test } from "bun:test"
import { BusLanesSolver } from "../lib/bus-lanes-solver"
import { BusLanesPipelineSolver } from "../lib/bus-lanes-pipeline-solver"
import { pairCouplingReports } from "../lib/pair-coupling"
import type { SimpleRouteJson } from "../lib/types"

test("undirected pair terminals can be declared in opposite orders", () => {
  const input: SimpleRouteJson = {
    layerCount: 2,
    minTraceWidth: 0.1,
    minTraceToPadEdgeClearance: 0.1,
    bounds: { minX: -6, maxX: 6, minY: -3, maxY: 3 },
    obstacles: [],
    connections: [
      {
        name: "P",
        pointsToConnect: [
          { x: -4, y: -0.11, layer: "top" },
          { x: 4, y: -0.11, layer: "top" },
        ],
      },
      {
        name: "N",
        pointsToConnect: [
          { x: 4, y: 0.11, layer: "top" },
          { x: -4, y: 0.11, layer: "top" },
        ],
      },
    ],
    differentialPairs: [
      {
        connectionNames: ["P", "N"],
        lengthTolerance: 0.127,
        traceGap: 0.12,
        maxUncoupledLength: 0.01,
      },
    ],
  }
  const original = JSON.stringify(input)
  const solver = new BusLanesPipelineSolver(input, { fanout: "none" })
  solver.solve()
  expect(solver.error).toBeNull()
  expect(solver.solved).toBe(true)
  expect(pairCouplingReports(input, solver.traces)[0].matched).toBe(true)
  for (const connection of input.connections) {
    const trace = solver.traces.find(
      (trace) => trace.connection_name === connection.name,
    )!
    const endpoints = [trace.route[0], trace.route.at(-1)!]
    for (const terminal of connection.pointsToConnect)
      expect(
        endpoints.some(
          (point) =>
            Math.hypot(point.x - terminal.x, point.y - terminal.y) < 1e-8,
        ),
      ).toBe(true)
  }
  const broken = structuredClone(solver.traces)
  broken[0].route[0].x += 0.5
  const rejected = BusLanesSolver.forValidation(
    { ...input, differentialPairs: [] },
    broken,
  )
  rejected.solve()
  expect(rejected.solved).toBe(false)
  expect(rejected.error).toContain("Broken lane endpoints")
  expect(JSON.stringify(input)).toBe(original)
})
