import { expect, test } from "bun:test"
import { pairCouplingReports } from "../lib/pair-coupling"
import type { SimpleRouteJson, Trace } from "../lib/types"

test("coupling boundaries use a conservative sub-micron length bound", () => {
  const width = 0.12
  const gap = 0.119
  const separation = width + gap
  const input: SimpleRouteJson = {
    layerCount: 2,
    minTraceWidth: width,
    bounds: { minX: 0, maxX: 10, minY: 0, maxY: 1 },
    connections: [],
    obstacles: [],
    differentialPairs: [
      {
        connectionNames: ["positive", "negative"],
        traceGap: gap,
        lengthTolerance: 3,
        maxUncoupledLength: 1.849,
      },
    ],
  }
  const traces: Trace[] = [
    {
      type: "pcb_trace",
      pcb_trace_id: "positive",
      connection_name: "positive",
      coupledSection: [1, 2],
      route: [0, 1, 9, 10].map((x) => ({
        route_type: "wire",
        x,
        y: 0,
        layer: "top",
        width,
      })),
    },
    {
      type: "pcb_trace",
      pcb_trace_id: "negative",
      connection_name: "negative",
      coupledSection: [0, 1],
      route: [1, 9].map((x) => ({
        route_type: "wire",
        x,
        y: separation,
        layer: "top",
        width,
      })),
    },
  ]
  const tolerance = gap * 0.1
  const extension = Math.sqrt((separation + tolerance) ** 2 - separation ** 2)
  const exactLength = 2 * (1 - extension)
  const report = pairCouplingReports(input, traces)[0]
  expect(report.conductors[0].uncoupledLengthMm).toBeGreaterThanOrEqual(
    exactLength,
  )
  expect(report.conductors[0].uncoupledLengthMm - exactLength).toBeLessThan(
    0.0005,
  )
  expect(report.matched).toBe(true)
  input.differentialPairs![0].maxUncoupledLength = exactLength - 0.0001
  expect(pairCouplingReports(input, traces)[0].matched).toBe(false)
})
