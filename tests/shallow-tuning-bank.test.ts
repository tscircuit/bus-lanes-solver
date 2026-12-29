import { expect, test } from "bun:test"
import { length } from "../lib/geometry"
import { tuneSmoothLengths } from "../lib/smooth-length-tuning"
import type { ConnectionName, SimpleRouteJson, Trace, Wire } from "../lib/types"

test("a correction smaller than a bend diameter uses one lobe in open space", (): void => {
  const route: Wire[] = [0, 6].map((x) => ({
    route_type: "wire",
    x,
    y: 0,
    layer: "top",
    width: 0.1,
  }))
  const trace: Trace = {
    type: "pcb_trace",
    pcb_trace_id: "data",
    connection_name: "data",
    route,
  }
  const input: SimpleRouteJson = {
    layerCount: 2,
    minTraceWidth: 0.1,
    minTraceToPadEdgeClearance: 0.1,
    bounds: { minX: -1, maxX: 7, minY: -2, maxY: 2 },
    obstacles: [],
    connections: [{ name: "data", pointsToConnect: route }],
  }
  const targets = new Map<ConnectionName, number>([["data", 6.1]])
  const [tuned] = tuneSmoothLengths(input, [trace], targets, {
    packMeanders: true,
  })
  expect(length(tuned.route)).toBeCloseTo(6.1, 6)
  expect(tuned.route[0]).toEqual(route[0])
  expect(tuned.route.at(-1)).toEqual(route[1])

  // A single excursion travels out to the peak and back exactly once.
  const offsets = tuned.route.map((point) => Math.abs(point.y))
  let travel = 0
  for (let i = 1; i < offsets.length; i++) {
    travel += Math.abs(offsets[i] - offsets[i - 1])
  }
  expect(travel).toBeCloseTo(2 * Math.max(...offsets), 6)
})
