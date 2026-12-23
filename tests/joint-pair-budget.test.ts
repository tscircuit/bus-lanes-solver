import { expect, test } from "bun:test"
import { balancePairDelay, type DelayPair } from "../lib/balance-pair-delay"
import { measureSignalPath } from "../lib/measure-signal-path"
import type { SimpleRouteJson, Trace, Wire } from "../lib/types"

function wire(x: number, layer: Wire["layer"]): Wire {
  return { route_type: "wire", x, y: 0, width: 0.1, layer }
}

test("split the error across overlapping length and delay limits on unlike layers", () => {
  const connections = [
    { name: "a", pointsToConnect: [wire(0, "top"), wire(2, "top")] },
    { name: "b", pointsToConnect: [wire(0, "bottom"), wire(2.4, "bottom")] },
  ]
  const input: SimpleRouteJson = {
    connections,
    obstacles: [],
    layerCount: 2,
    minTraceWidth: 0.1,
    defaultObstacleMargin: 0.1,
    bounds: { minX: -1, maxX: 4, minY: -2, maxY: 2 },
  }
  const traces = connections.map(
    ({ name, pointsToConnect }): Trace => ({
      type: "pcb_trace",
      pcb_trace_id: name,
      connection_name: name,
      route: pointsToConnect,
    }),
  )
  const delay = { psPerMm: { top: 6, bottom: 5.5 }, viaPsPerMm: 7 }
  const pair: DelayPair = {
    signals: [
      { connectionName: "a", from: wire(0, "top"), to: wire(2, "top") },
      { connectionName: "b", from: wire(0, "bottom"), to: wire(2.4, "bottom") },
    ],
    tolerancePs: 0.76,
  }
  const delayOnly = balancePairDelay({ input, traces, delay, pairs: [pair] })
  const before = measureSignalPath({
    input,
    traces: delayOnly,
    ...pair.signals[0],
  })!
  expect(2.4 - before).toBeGreaterThan(0.13)
  for (const signals of [
    pair.signals,
    [pair.signals[1], pair.signals[0]] as DelayPair["signals"],
  ]) {
    const result = balancePairDelay({
      input,
      traces,
      delay,
      pairs: [{ ...pair, signals, lengthTolerance: 0.13 }],
    })
    const path = { input, traces: result, ...pair.signals[0] }
    expect(Math.abs(measureSignalPath(path)! - 2.4)).toBeLessThan(0.13)
    expect(
      Math.abs(measureSignalPath({ ...path, delay })! - 13.2),
    ).toBeLessThan(0.76)
    expect(traces[0].route).toHaveLength(2)
  }
})
