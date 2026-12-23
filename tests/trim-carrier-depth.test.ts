import { expect, test } from "bun:test"
import type { PairPaths } from "../lib/route-coupled-carriers"
import { trimCoupledCarriers } from "../lib/tune-coupled-carriers"
import { traceLength } from "../lib"
import type { SimpleRouteJson, Via, Wire } from "../lib/types"

test("pair trimming measures the same via travel in the target and the fixed launches", () => {
  const names: [string, string] = ["p", "n"]
  const paths: PairPaths = names.map((name, i) => {
    const y = i * 0.6
    const wire = (x: number, y: number, layer = "inner1"): Wire => ({
      route_type: "wire",
      x,
      y,
      layer,
      width: 0.1,
    })
    const via = (x: number, from: string, to: string): Via => ({
      route_type: "via",
      x,
      y,
      from_layer: from,
      to_layer: to,
      via_diameter: 0.3,
    })
    return {
      type: "pcb_trace",
      pcb_trace_id: name,
      connection_name: name,
      coupledSection: [4, 5],
      route: [
        wire(0, y, "top"),
        wire(1, y, "top"),
        via(1, "top", "inner1"),
        wire(1, y),
        wire(1.2, 0.2 + i * 0.2),
        wire(7, 0.2 + i * 0.2),
        wire(7.2, y),
        wire(11, y),
        via(11, "inner1", "top"),
        wire(11, y, "top"),
        wire(12 + i * 0.2, y, "top"),
      ],
    }
  })
  const input: SimpleRouteJson = {
    layerCount: 4,
    layerDepths: { top: 0, inner1: 0.3, inner2: 1.2, bottom: 1.5 },
    minTraceWidth: 0.1,
    bounds: { minX: -2, maxX: 14, minY: -3, maxY: 3 },
    obstacles: [],
    connections: names.map((name, i) => ({
      name,
      pointsToConnect: [0, 12 + i * 0.2].map((x) => ({
        x,
        y: i * 0.6,
        layer: "top",
      })),
    })),
    differentialPairs: [
      {
        connectionNames: names,
        traceGap: 0.1,
        lengthTolerance: 0.05,
        maxUncoupledLength: 7.5,
      },
    ],
  }
  const result = trimCoupledCarriers({ input, paths, copper: [] })
  const expected = traceLength(input, paths[1])
  // Two 0.30 mm spans carry the signal. The rest of each barrel is a stub.
  expect(expected - traceLength({}, paths[1])).toBeCloseTo(0.6, 6)
  expect(traceLength(input, result[0])).toBeCloseTo(expected, 4)
  expect(traceLength(input, result[1])).toBeCloseTo(expected, 4)
})
