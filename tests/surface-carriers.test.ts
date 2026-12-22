import { expect, test } from "bun:test"
import { alignCoupledCarriers } from "../lib/tune-coupled-carriers"
import type { SimpleRouteJson } from "../lib/types"
import type { PairPaths } from "../lib/route-coupled-carriers"

test("a matched surface pair retains both pads and its full coupled section", () => {
  const names: [string, string] = ["clk+", "clk-"]
  const connections = names.map((name, index) => ({
    name,
    pointsToConnect: [0, 6].map((x) => ({ x, y: index * 0.2, layer: "top" })),
  }))
  const input: SimpleRouteJson = {
    layerCount: 2,
    minTraceWidth: 0.1,
    bounds: { minX: -2, maxX: 8, minY: -2, maxY: 2 },
    obstacles: [],
    connections,
    differentialPairs: [
      {
        connectionNames: names,
        lengthTolerance: 0.1,
        traceGap: 0.1,
        maxUncoupledLength: 0.1,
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
  const original = structuredClone(paths)
  const result = alignCoupledCarriers({ input, paths, pitch: 0.1 })
  expect(result).toEqual(original)
})
