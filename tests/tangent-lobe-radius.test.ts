import { expect, test } from "bun:test"
import { length } from "../lib/geometry"
import { tuningPathIsSelfClear } from "../lib/length-tuning"
import { alignCoupledCarriers } from "../lib/tune-coupled-carriers"
import type { PairPaths } from "../lib/route-coupled-carriers"
import type { SimpleRouteJson } from "../lib/types"

test("a short pair can be tuned with lobes that clear themselves", () => {
  const names: [string, string] = ["clk+", "clk-"]
  const connections = names.map((name, index) => ({
    name,
    pointsToConnect: [0, 4].map((x) => ({ x, y: index * 0.2, layer: "top" })),
  }))
  const sibling = {
    name: "data",
    pointsToConnect: [-1, 5].map((x) => ({ x, y: 8, layer: "top" })),
  }
  const input: SimpleRouteJson = {
    layerCount: 2,
    minTraceWidth: 0.1,
    minTraceToPadEdgeClearance: 0.1,
    bounds: { minX: -5, maxX: 9, minY: -8, maxY: 12 },
    // The pair runs in a channel that leaves 0.8 mm on either side.
    obstacles: [-0.8, 1].map((y) => ({
      type: "rect",
      layers: ["top"],
      center: { x: 2, y },
      width: 8,
      height: 0.2,
      connectedTo: [],
    })),
    connections: [...connections, sibling],
    buses: [
      {
        busId: "bus",
        connectionNames: [...names, "data"],
        maxLengthSkew: 0.4,
      },
    ],
    differentialPairs: [
      {
        connectionNames: names,
        lengthTolerance: 0.1,
        traceGap: 0.1,
        maxUncoupledLength: 1,
      },
    ],
  }
  const paths: PairPaths = connections.map(({ name, pointsToConnect }) => ({
    type: "pcb_trace",
    pcb_trace_id: name,
    connection_name: name,
    coupledSection: [0, 1],
    route: pointsToConnect.map((pad) => ({
      ...pad,
      route_type: "wire",
      width: 0.1,
    })),
  }))

  for (const { route } of alignCoupledCarriers({ input, paths, pitch: 0.1 })) {
    expect(length(route)).toBeCloseTo(5.8, 2)
    expect(tuningPathIsSelfClear(route, 0.2)).toBe(true)
  }
})
