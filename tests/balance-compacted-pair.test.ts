import { expect, test } from "bun:test"
import { balancePairApproaches } from "../lib/balance-pair-approaches"
import { signalTrace } from "../lib/flexible-signal-state"
import { pairLengthReports } from "../lib/route-lengths"
import type { SimpleRouteJson, Trace } from "../lib/types"

function balance(input: SimpleRouteJson, traces: Trace[]): Trace[] {
  const work = balancePairApproaches({
    input,
    traces,
    options: { smoothTuning: true },
  })
  let result = work.next()
  while (!result.done) result = work.next()
  return result.value
}

test("balance a compacted pair within its package without moving the coupled run", () => {
  const routes = [
    [
      [0, 0],
      [0, 5],
      [0, 5.24],
      [-0.5, 5.74],
      [-0.75, 5.74],
    ],
    [
      [0.22, 0],
      [0.22, 5],
      [1.17, 5.95],
    ],
  ].map((points) => points.map(([x, y]) => ({ x, y, layer: "top" })))
  const input: SimpleRouteJson = {
    bounds: { minX: -3, maxX: 3, minY: -1, maxY: 8 },
    minTraceWidth: 0.12,
    minTraceToPadEdgeClearance: 0.1,
    layerCount: 2,
    obstacles: [],
    connections: routes.map((points, index) => ({
      name: String(index),
      pointsToConnect: [points[0], points.at(-1)!],
    })),
    differentialPairs: [
      {
        connectionNames: ["0", "1"],
        traceGap: 0.1,
        maxUncoupledLength: 2,
        lengthTolerance: 0.2,
      },
    ],
  }
  const traces = input.connections.map((connection, index) => {
    const trace = signalTrace(input, connection, routes[index], "top")
    trace.coupledSection = [0, 1]
    return trace
  })
  const before = structuredClone(traces)
  const balanced = balance(input, traces)
  expect(pairLengthReports(input, traces)[0].skewMm).toBeGreaterThan(0.14)
  expect(pairLengthReports(input, balanced)[0].skewMm).toBeCloseTo(0, 8)
  expect(balanced[0].route).toHaveLength(traces[0].route.length)
  expect(balanced[0].route.slice(0, 2)).toEqual(traces[0].route.slice(0, 2))
  expect(balanced[0].route.at(-1)).toEqual(traces[0].route.at(-1))
  expect(balanced[1]).toEqual(traces[1])
  expect(traces).toEqual(before)
  // A segment within a tuned curve must not be translated like a straight run.
  const curved = structuredClone(traces)
  curved[0].curvedSegments = [3]
  expect(balance(input, curved)).toBe(curved)

  const reversed = traces.map((trace) => ({
    ...trace,
    route: trace.route.toReversed(),
    coupledSection: [trace.route.length - 2, trace.route.length - 1] as [
      number,
      number,
    ],
  }))
  expect(balance(input, reversed)[0].route).toEqual(
    balanced[0].route.toReversed(),
  )

  input.buses = [{ busId: "limit", connectionNames: ["0"], maxLength: 6.25 }]
  expect(balance(input, traces)).toBe(traces)
})
