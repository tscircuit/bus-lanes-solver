import { expect, test } from "bun:test"
import { joinedSignalGeometryIsValid } from "lib/joined-signal-geometry"
import type { SimpleRouteJson, Trace, Wire } from "lib/types"

test("joined approaches cannot shortcut through copper from an earlier layer run", () => {
  const input: SimpleRouteJson = {
    layerCount: 2,
    minTraceWidth: 0.1,
    bounds: { minX: -5, maxX: 5, minY: -3, maxY: 3 },
    obstacles: [],
    connections: [],
    minTraceToPadEdgeClearance: 0.1,
  }
  const wire = (x: number, y: number, layer = "top"): Wire => ({
    x,
    y,
    layer,
    width: 0.1,
    route_type: "wire",
  })
  const trace: Trace = {
    type: "pcb_trace",
    pcb_trace_id: "signal",
    connection_name: "signal",
    route: [
      wire(-4, 0),
      wire(-2, 0),
      {
        x: -2,
        y: 0,
        route_type: "via",
        from_layer: "top",
        to_layer: "bottom",
        via_diameter: 0.3,
      },
      wire(-2, 0, "bottom"),
      wire(-2, -2, "bottom"),
      wire(2, -2, "bottom"),
      wire(2, 0, "bottom"),
      {
        x: 2,
        y: 0,
        route_type: "via",
        from_layer: "bottom",
        to_layer: "top",
        via_diameter: 0.3,
      },
      wire(2, 0),
      wire(2, 2),
      wire(-2.05, 2),
      wire(-2.05, 0.02),
      wire(-3, 0.02),
    ],
  }
  const before = structuredClone(trace)
  expect(
    joinedSignalGeometryIsValid({ input, trace, smoothTuning: false }),
  ).toBe(false)
  const viaContact = structuredClone(trace)
  for (const p of viaContact.route.slice(-2)) p.y = 0.15
  expect(
    joinedSignalGeometryIsValid({
      input,
      trace: viaContact,
      smoothTuning: false,
    }),
  ).toBe(false)
  const clear = structuredClone(trace)
  for (const p of clear.route.slice(-2)) p.y = 0.5
  expect(
    joinedSignalGeometryIsValid({ input, trace: clear, smoothTuning: false }),
  ).toBe(true)
  expect(trace).toEqual(before)
})
