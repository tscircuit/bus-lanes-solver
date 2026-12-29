import { expect, test } from "bun:test"
import { signalTrace } from "../lib/flexible-signal-state"
import { shortenMatchedDetour } from "../lib/shorten-matched-detour"
import { traceLength } from "../lib/trace-length"
import type { SimpleRouteJson, Trace } from "../lib/types"

function shorten(input: SimpleRouteJson, traces: Trace[]): Trace[] {
  const work = shortenMatchedDetour({
    input,
    traces,
    options: { smoothTuning: true },
  })
  let step = work.next()
  while (!step.done) step = work.next()
  return step.value
}

test("shortening a matched detour keeps the tightest overlapping range and the other lanes", () => {
  const paths = [
    [
      [-4, 0],
      [-4, 1],
      [-2, 3],
      [2, 3],
      [4, 1],
      [4, 0],
    ],
    [
      [-4, -1],
      [4, -1],
    ],
    [
      [-5, -2],
      [5, -2],
    ],
  ].map((points) => points.map(([x, y]) => ({ x, y, layer: "top" })))
  const input: SimpleRouteJson = {
    bounds: { minX: -6, maxX: 6, minY: -3, maxY: 4 },
    layerCount: 2,
    minTraceWidth: 0.1,
    minTraceToPadEdgeClearance: 0.1,
    obstacles: [],
    connections: paths.map((points, i) => ({
      name: String(i),
      pointsToConnect: [points[0], points.at(-1)!],
    })),
    buses: [
      { busId: "data", connectionNames: ["0", "1"], maxLengthSkew: 4 },
      { busId: "subgroup", connectionNames: ["0", "2"], maxLengthSkew: 2 },
    ],
  }
  const traces = input.connections.map((c, i) =>
    signalTrace(input, c, paths[i], "top"),
  )
  const before = structuredClone(traces)
  const result = shorten(input, traces)
  expect(traceLength(input, result[0])).toBeCloseTo(10, 6)
  expect(result.slice(1)).toEqual(before.slice(1))
  expect(traces).toEqual(before)
  expect(shorten({ ...input, traces: [traces[1]] }, traces)).toBe(traces)
})
