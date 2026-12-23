import { expect, test } from "bun:test"
import { length } from "../lib/geometry"
import { alignCoupledCarriers } from "../lib/tune-coupled-carriers"
import type { PairPaths } from "../lib/route-coupled-carriers"
import type { SimpleRouteJson } from "../lib/types"

test("a pair is tuned to the middle of the window of its longest sibling", () => {
  const names: [string, string] = ["clk+", "clk-"]
  const connections = names.map((name, index) => ({
    name,
    pointsToConnect: [0, 14].map((x) => ({ x, y: index * 0.2, layer: "top" })),
  }))
  const sibling = {
    name: "data",
    pointsToConnect: [-3, 17].map((x) => ({ x, y: 6, layer: "top" })),
  }
  const input: SimpleRouteJson = {
    layerCount: 2,
    minTraceWidth: 0.1,
    minTraceToPadEdgeClearance: 0.1,
    bounds: { minX: -5, maxX: 19, minY: -5, maxY: 8 },
    obstacles: [],
    connections: [...connections, sibling],
    buses: [
      { busId: "bus", connectionNames: [...names, "data"], maxLengthSkew: 4 },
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

  const tuned = alignCoupledCarriers({ input, paths, pitch: 0.1 })

  // The sibling needs 20 mm. The pair may be up to 4 mm shorter.
  for (const { route } of tuned) {
    expect(length(route)).toBeGreaterThan(17.8)
    expect(length(route)).toBeLessThan(18.2)
  }
})
