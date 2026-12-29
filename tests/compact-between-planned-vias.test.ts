import { expect, test } from "bun:test"
import { carrierCompactionView } from "../lib/carrier-compaction-view"
import type { Trace, Wire } from "../lib/types"

test("a long pad approach stays fixed when compacting a short bus span", () => {
  const pad: Wire = { route_type: "wire", x: 0, y: 0, layer: "top", width: 0.1 }
  const end: Wire = { ...pad, x: 10 }
  const trace: Trace = {
    type: "pcb_trace",
    pcb_trace_id: "trace",
    connection_name: "net",
    route: [
      pad,
      { ...pad, x: 7 },
      { route_type: "via", x: 7, y: 0, from_layer: "top", to_layer: "bottom" },
      { ...pad, x: 7, layer: "bottom" },
      { ...pad, x: 9, layer: "bottom" },
      { route_type: "via", x: 9, y: 0, from_layer: "bottom", to_layer: "top" },
      { ...pad, x: 9 },
      end,
    ],
  }
  const view = carrierCompactionView({
    input: {
      bounds: { minX: -1, maxX: 11, minY: -1, maxY: 1 },
      layerCount: 2,
      obstacles: [],
      minTraceWidth: pad.width,
      connections: [{ name: "net", pointsToConnect: [pad, end] }],
    },
    traces: [trace],
    preserveEscapes: true,
  })!
  expect(view.carriers[0].route).toEqual(trace.route.slice(3, 5))
  expect(view.join(view.carriers)).toEqual([trace])
})
