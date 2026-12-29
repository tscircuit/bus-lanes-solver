import { expect, test } from "bun:test"
import { refineMatchedPairs } from "../lib/refine-matched-pairs"
import { signalTrace } from "../lib/flexible-signal-state"
import { pairLengthReports } from "../lib/route-lengths"
import type { SimpleRouteJson } from "../lib/types"

test("trim a package bevel to match a pair without disturbing the coupled section", () => {
  const routes = [
    [
      [0, 0],
      [0, 5],
      [0, 5.3],
      [-0.3, 5.6],
      [-0.5, 5.6],
    ],
    [
      [0.22, 0],
      [0.22, 5],
      [0.82, 5.6],
    ],
  ].map((points) => points.map(([x, y]) => ({ x, y, layer: "top" })))
  const input: SimpleRouteJson = {
    bounds: { minX: -5, maxX: 10, minY: -5, maxY: 10 },
    layerCount: 2,
    minTraceWidth: 0.12,
    minTraceToPadEdgeClearance: 0.1,
    obstacles: [],
    connections: routes.map((route, i) => ({
      name: String(i),
      pointsToConnect: [route[0], route.at(-1)!],
    })),
    differentialPairs: [
      {
        connectionNames: ["0", "1"],
        lengthTolerance: 0.2,
        traceGap: 0.1,
        maxUncoupledLength: 2,
      },
    ],
  }
  const retained = input.connections.map((c, i) => {
    const trace = signalTrace(input, c, routes[i], "top")
    trace.coupledSection = [0, 1]
    return trace
  })
  const state = {
    native: input,
    pending: input,
    retained,
    traces: [],
    escapes: [],
  }
  const before = structuredClone(state)
  const work = refineMatchedPairs({
    state,
    options: { smoothTuning: true },
    pass: "balance",
  })
  let result = work.next()
  while (!result.done) result = work.next()
  const after = result.value.retained
  expect(pairLengthReports(input, retained)[0].skewMm).toBeGreaterThan(0.07)
  expect(pairLengthReports(input, after)[0].skewMm).toBeCloseTo(0, 8)
  expect(after[0].route.slice(0, 2)).toEqual(retained[0].route.slice(0, 2))
  expect(after[0].route.at(-1)).toEqual(retained[0].route.at(-1))
  expect(after[1]).toEqual(retained[1])
  expect(state).toEqual(before)

  // The shorter bevel would remove required length from another matching group.
  input.buses = [
    { busId: "long", connectionNames: ["0"], minLength: 5.9 },
    { busId: "short", connectionNames: ["1"], maxLength: 5.86 },
  ]
  const blocked = refineMatchedPairs({
    state,
    options: { smoothTuning: true },
    pass: "balance",
  })
  let step = blocked.next()
  while (!step.done) step = blocked.next()
  expect(step.value).toBe(state)
})
