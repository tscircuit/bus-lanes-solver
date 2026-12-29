import { expect, test } from "bun:test"
import { assertMatchedCarriers } from "../lib/assert-matched-carriers"
import type { SimpleRouteJson, Trace } from "../lib/types"

test("the final bus must include every conductor and satisfy its pad-to-pad skew", () => {
  const names = ["dq0", "dq1"]
  const connections = names.map((name, y) => ({
    name,
    pointsToConnect: [
      { x: 0, y, layer: "top" },
      { x: 3, y, layer: "top" },
    ],
  }))
  const input: SimpleRouteJson = {
    minTraceWidth: 0.1,
    layerCount: 2,
    bounds: { minX: -1, maxX: 4, minY: -1, maxY: 3 },
    obstacles: [],
    connections,
    buses: [{ busId: "data", connectionNames: names, maxLengthSkew: 0.1 }],
  }
  const traces: Trace[] = connections.map(({ name, pointsToConnect }) => ({
    type: "pcb_trace",
    pcb_trace_id: name,
    connection_name: name,
    route: pointsToConnect.map((p) => ({
      ...p,
      route_type: "wire",
      width: 0.1,
    })),
  }))

  assertMatchedCarriers(input, traces)
  expect(() => assertMatchedCarriers(input, [traces[0]])).toThrow(
    "Missing bus paths",
  )
  traces[1].route.splice(1, 0, {
    route_type: "wire",
    layer: "top",
    x: 1.5,
    y: 1.7,
    width: 0.1,
  })
  expect(() => assertMatchedCarriers(input, traces)).toThrow("Length skew")
})
