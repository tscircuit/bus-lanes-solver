import { expect, test } from "bun:test"
import { terminalViaCopperIsClear } from "../lib/terminal-via-clearance"
import type { SimpleRouteJson, Trace } from "../lib/types"

test("terminalViaCopperIsClear matches supplied fanout traces by source_trace_id and handles empty paths", () => {
  const input: SimpleRouteJson = {
    layerCount: 4,
    minTraceWidth: 0.1,
    bounds: { minX: -10, maxX: 10, minY: -10, maxY: 10 },
    connections: [
      {
        name: "DQ0",
        source_trace_id: "source_trace_dq0",
        pointsToConnect: [
          { x: 0, y: 0, layer: "inner1" },
          { x: 5, y: 0, layer: "inner1" },
        ],
      },
    ],
    obstacles: [],
    traces: [
      {
        type: "pcb_trace",
        pcb_trace_id: "fanout_dq0",
        source_trace_id: "source_trace_dq0",
        route: [
          {
            route_type: "via",
            x: 0,
            y: 0,
            from_layer: "top",
            to_layer: "inner1",
            via_diameter: 0.3,
          },
        ],
      },
      {
        type: "pcb_trace",
        pcb_trace_id: "fanout_other",
        source_trace_id: "source_trace_other",
        route: [
          {
            route_type: "via",
            x: 2,
            y: 0,
            from_layer: "top",
            to_layer: "inner1",
            via_diameter: 0.6,
          },
        ],
      },
    ],
  }

  const trace: Trace = {
    type: "pcb_trace",
    pcb_trace_id: "routed_dq0",
    connection_name: "DQ0",
    route: [
      { route_type: "wire", x: 0, y: 0, layer: "inner1", width: 0.1 },
      { route_type: "wire", x: 5, y: 0, layer: "inner1", width: 0.1 },
    ],
  }

  const returningAcrossOwnVia = [
    { x: 0, y: 0 },
    { x: 1, y: 0 },
    { x: 1, y: 0.1 },
    { x: 0, y: 0.1 },
    { x: 5, y: 0.1 },
    { x: 5, y: 0 },
  ]
  expect(terminalViaCopperIsClear(input, trace, returningAcrossOwnVia)).toBe(
    false,
  )

  const clearPath = [
    { x: 0, y: 0 },
    { x: 2, y: 0 },
    { x: 5, y: 0 },
  ]
  expect(terminalViaCopperIsClear(input, trace, clearPath)).toBe(true)
  expect(terminalViaCopperIsClear(input, trace, [])).toBe(true)
})
