import { expect, test } from "bun:test"
import { length } from "../lib/geometry"
import type { PairPaths } from "../lib/route-coupled-carriers"
import { alignCoupledCarriers } from "../lib/tune-coupled-carriers"
import type { SimpleRouteJson, Wire } from "../lib/types"

function wire(x: number, y: number, layer: string): Wire {
  return { route_type: "wire", width: 0.1, layer, x, y }
}

test("equal via spans on a matched bus leave its planar tuning unchanged", () => {
  const names: [string, string] = ["p", "n"]
  const paths: PairPaths = names.map((name, i) => {
    const y = i * 0.4
    return {
      type: "pcb_trace",
      pcb_trace_id: name,
      connection_name: name,
      coupledSection: [4, 5],
      route: [
        wire(0, y, "top"),
        wire(1, y, "top"),
        {
          route_type: "via",
          x: 1,
          y,
          from_layer: "top",
          to_layer: "inner1",
          via_diameter: 0.15,
        },
        wire(1, y, "inner1"),
        wire(1.1, 0.1 + 0.2 * i, "inner1"),
        wire(10.9, 0.1 + 0.2 * i, "inner1"),
        wire(11, y, "inner1"),
        {
          route_type: "via",
          x: 11,
          y,
          from_layer: "inner1",
          to_layer: "top",
          via_diameter: 0.15,
        },
        wire(11, y, "top"),
        wire(12, y, "top"),
      ],
    }
  })
  const terminals = [...names, "data"]
  const input: SimpleRouteJson = {
    layerCount: 4,
    minTraceWidth: 0.1,
    minTraceToPadEdgeClearance: 0.05,
    bounds: { minX: -2, maxX: 14, minY: -5, maxY: 5 },
    obstacles: [],
    connections: terminals.map((name, i) => ({
      name,
      pointsToConnect: [0, 12].map((x) => ({ x, y: i * 0.4, layer: "top" })),
    })),
    differentialPairs: [
      {
        connectionNames: names,
        traceGap: 0.1,
        lengthTolerance: 0.05,
        maxUncoupledLength: 7.5,
      },
    ],
    buses: [{ busId: "byte", connectionNames: terminals, maxLengthSkew: 0.5 }],
  }
  const planar = alignCoupledCarriers({ input, paths, pitch: 0.05 })
  input.layerDepths = { top: 0, inner1: 0.33, inner2: 1.2, bottom: 1.5 }
  const physical = alignCoupledCarriers({ input, paths, pitch: 0.05 })
  for (const [i, trace] of planar.entries()) {
    const tunedLength = length(trace.route)
    expect(tunedLength).toBeGreaterThan(length(paths[i].route))
    expect(length(physical[i].route)).toBeCloseTo(tunedLength, 6)
  }
})
