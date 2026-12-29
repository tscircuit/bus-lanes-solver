import { expect, test } from "bun:test"
import { length } from "../lib/geometry"
import { tuneSmoothLengths } from "../lib/smooth-length-tuning"
import type { SimpleRouteJson, Trace, Wire } from "../lib/types"

test("a second tuning pass keeps equal return arms near the pads clear", () => {
  const route: Wire[] = [
    [0, 0],
    [4, 0],
    [5, 1],
    [9, 1],
    [10, 0],
    [14 + 1e-13, 0],
  ].map(([x, y]) => ({ route_type: "wire", x, y, width: 0.1, layer: "top" }))
  const input: SimpleRouteJson = {
    bounds: { minX: -1, minY: -4, maxX: 15, maxY: 5 },
    layerCount: 2,
    minTraceWidth: 0.1,
    obstacles: [],
    connections: [{ name: "DQ", pointsToConnect: [route[0], route[5]] }],
  }
  const trace: Trace = {
    type: "pcb_trace",
    pcb_trace_id: "data",
    connection_name: "DQ",
    curvedSegments: [2, 4],
    route,
  }
  const target = length(route) + 1
  const [tuned] = tuneSmoothLengths(input, [trace], new Map([["DQ", target]]))
  expect(length(tuned.route)).toBeCloseTo(target, 5)
  expect(tuned.route.slice(0, 2)).toEqual(route.slice(0, 2))
  expect(tuned.route.slice(-2)).toEqual(route.slice(-2))
})
