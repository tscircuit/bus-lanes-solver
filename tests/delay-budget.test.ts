import { test, expect } from "bun:test"
import { balancePairDelay, type DelayPair } from "../lib/balance-pair-delay"
import { measureSignalPath } from "../lib/measure-signal-path"
import type { SimpleRouteJson, Trace, Wire } from "../lib/types"

function point(x: number, y: number): Wire {
  return {
    x,
    y,
    width: 0.1,
    route_type: "wire",
    layer: "top",
  }
}

test("tune a shorter path only when a clear fold fits", () => {
  const connections = [
    { name: "a", pointsToConnect: [point(0, 0), point(2, 0)] },
    { name: "b", pointsToConnect: [point(0, 1), point(3, 1)] },
  ]
  const input: SimpleRouteJson = {
    connections,
    obstacles: [],
    layerCount: 2,
    minTraceWidth: 0.1,
    defaultObstacleMargin: 0.1,
    bounds: { minX: -1, maxX: 4, minY: -2, maxY: 3 },
  }
  const traces = connections.map(
    ({ name, pointsToConnect }): Trace => ({
      type: "pcb_trace",
      pcb_trace_id: name,
      connection_name: name,
      route: pointsToConnect,
    }),
  )
  const before = structuredClone(traces)
  const delay = { psPerMm: { top: 6, bottom: 6 }, viaPsPerMm: 7 }
  const pair: DelayPair = {
    signals: [
      { connectionName: "a", from: point(0, 0), to: point(2, 0) },
      { connectionName: "b", from: point(0, 1), to: point(3, 1) },
    ],
    tolerancePs: 0.05,
  }
  const matched = balancePairDelay({ input, traces, delay, pairs: [pair] })
  expect(
    measureSignalPath({ input, traces: matched, delay, ...pair.signals[0] }),
  ).toBeCloseTo(18, 6)
  const keepout = {
    center: { x: 1, y: 0 },
    width: 2,
    height: 2,
    layers: ["top"],
    connectedTo: [],
  }
  const blocked = { ...input, obstacles: [keepout] }
  expect(() =>
    balancePairDelay({ input: blocked, traces, delay, pairs: [pair] }),
  ).toThrow("Insufficient room")
  expect(traces).toEqual(before)
})
