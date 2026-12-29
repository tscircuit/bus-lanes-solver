import { expect, test } from "bun:test"
import { measureSignalPath } from "../lib/measure-signal-path"

test("a path between two inner layers omits both unused via stubs", () => {
  const at = { x: 1, y: 1 }
  const measured = measureSignalPath({
    input: {
      layerCount: 4,
      layerDepths: { top: 0, inner1: 0.12, inner2: 1.38, bottom: 1.5 },
      minTraceWidth: 0.1,
      bounds: { minX: 0, minY: 0, maxX: 4, maxY: 4 },
      obstacles: [],
      connections: [],
    },
    traces: [
      {
        type: "pcb_trace",
        pcb_trace_id: "clock",
        connection_name: "CLK",
        route: [
          {
            route_type: "via",
            ...at,
            from_layer: "top",
            to_layer: "bottom",
            layers: ["bottom", "inner1", "top", "inner2"],
          },
        ],
      },
    ],
    connectionName: "CLK",
    from: { ...at, layer: "inner1" },
    to: { ...at, layer: "inner2" },
  })
  expect(measured).toBeCloseTo(1.26, 8)
})
