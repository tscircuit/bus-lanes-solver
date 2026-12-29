import { expect, test } from "bun:test"
import { carrierCompactionView } from "../lib/carrier-compaction-view"
import type { SimpleRouteJson, Trace, Wire } from "../lib"

test("refining a carrier retains the physical escapes and their curve annotations", () => {
  const wire: Wire = {
    route_type: "wire",
    x: 0,
    y: 0,
    layer: "inner1",
    width: 0.1,
  }
  const trace: Trace = {
    type: "pcb_trace",
    pcb_trace_id: "trace",
    connection_name: "net",
    route: [
      { ...wire, x: -1, layer: "top" },
      { ...wire, layer: "top" },
      { route_type: "via", x: 0, y: 0, from_layer: "top", to_layer: "inner1" },
      wire,
      { ...wire, x: 2, y: 0.5 },
      { ...wire, x: 4 },
      {
        route_type: "via",
        x: 4,
        y: 0,
        from_layer: "inner1",
        to_layer: "bottom",
      },
      { ...wire, x: 4, layer: "bottom" },
      { ...wire, x: 5, y: 0.25, layer: "bottom" },
    ],
    curvedSegments: [4, 5, 8],
    coupledSection: [3, 5],
  }
  const input: SimpleRouteJson = {
    layerCount: 4,
    minTraceWidth: 0.1,
    obstacles: [],
    bounds: { minX: -2, maxX: 6, minY: -1, maxY: 1 },
    connections: [
      {
        name: "net",
        pointsToConnect: [trace.route[0] as Wire, trace.route.at(-1)! as Wire],
      },
    ],
  }
  const view = carrierCompactionView({ input, traces: [trace] })!
  const carrier = view.carriers[0]
  carrier.route.splice(1, 0, { ...wire, x: 1, y: 0.125 })
  carrier.curvedSegments = [1, 2, 3]
  carrier.coupledSection = [0, 3]
  const [joined] = view.join(view.carriers)
  expect(joined.route.slice(0, 3)).toEqual(trace.route.slice(0, 3))
  expect(joined.route.slice(-3)).toEqual(trace.route.slice(-3))
  expect(joined.curvedSegments!.map((index) => joined.route[index])).toEqual([
    ...carrier.route.slice(1),
    trace.route[8],
  ])
  expect(joined.coupledSection!.map((index) => joined.route[index])).toEqual([
    trace.route[3],
    trace.route[5],
  ])
})
