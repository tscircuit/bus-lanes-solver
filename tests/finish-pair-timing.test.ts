import { expect, test } from "bun:test"
import { finishPairTiming } from "../lib/finish-surface-timing"
import { signalTrace } from "../lib/flexible-signal-state"
import { pairLengthReports } from "../lib/route-lengths"
import type { SimpleRouteJson } from "../lib/types"

function finish(input: SimpleRouteJson): number | null {
  const traces = input.connections.map((c) =>
    signalTrace(input, c, c.pointsToConnect, "top"),
  )
  const work = finishPairTiming({
    state: { native: input, pending: input, traces, retained: [], escapes: [] },
    options: { smoothTuning: true, denseSearch: true },
  })
  let step = work.next()
  while (!step.done) step = work.next()
  const result = step.value!
  const report = pairLengthReports(input, result.retained)[0]
  expect(report.matched).toBe(true)
  expect(result.pending.differentialPairs).toEqual(input.differentialPairs)
  return report.skewMm
}

test("fresh pairs aim for equal lengths while respecting the shorter leg's maximum", () => {
  const input: SimpleRouteJson = {
    layerCount: 2,
    minTraceWidth: 0.1,
    bounds: { minX: -2, maxX: 12, minY: -3, maxY: 6 },
    obstacles: [],
    connections: ["P", "N"].map((name, i) => ({
      name,
      pointsToConnect: [
        { x: 0, y: i * 2, layer: "top" },
        { x: 8 + i * 0.2, y: i * 2, layer: "top" },
      ],
    })),
    buses: [{ busId: "limited", connectionNames: ["P"], maxLength: 8.1 }],
    differentialPairs: [{ connectionNames: ["P", "N"], lengthTolerance: 0.25 }],
  }
  expect(finish(input)).toBeCloseTo(0.2, 6)
  expect(finish({ ...input, buses: [] })).toBeCloseTo(0, 6)
  expect(input.differentialPairs![0].lengthTolerance).toBe(0.25)
})
