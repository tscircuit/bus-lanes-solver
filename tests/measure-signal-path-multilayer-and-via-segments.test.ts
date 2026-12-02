import { expect, test } from "bun:test"
import { measureSignalPath } from "../lib/measure-signal-path"
import type { SimpleRouteJson, Trace } from "../lib/types"

test("measureSignalPath connects multi-layer Terminal.layers and direct wire-via-wire transitions", () => {
  const srj: SimpleRouteJson = {
    layerCount: 2,
    minTraceWidth: 0.1,
    bounds: { minX: -10, maxX: 10, minY: -10, maxY: 10 },
    connections: [],
    obstacles: [],
  }

  const bottomTrace: Trace = {
    type: "pcb_trace",
    pcb_trace_id: "bottom_trace",
    connection_name: "SIG_A",
    route: [
      { route_type: "wire", x: 0, y: 0, layer: "bottom", width: 0.1 },
      { route_type: "wire", x: 5, y: 0, layer: "bottom", width: 0.1 },
    ],
  }

  expect(
    measureSignalPath({
      input: srj,
      traces: [bottomTrace],
      connectionName: "SIG_A",
      from: {
        x: 0,
        y: 0,
        layer: "top",
        layers: ["top", "bottom"],
        pcb_port_id: "p1",
      },
      to: {
        x: 5,
        y: 0,
        layer: "top",
        layers: ["top", "bottom"],
        pcb_port_id: "p2",
      },
    }),
  ).toBeCloseTo(5, 6)

  const directViaTrace: Trace = {
    type: "pcb_trace",
    pcb_trace_id: "direct_via_trace",
    connection_name: "SIG_B",
    route: [
      { route_type: "wire", x: 0, y: 0, layer: "top", width: 0.1 },
      {
        route_type: "via",
        x: 2,
        y: 0,
        from_layer: "top",
        to_layer: "bottom",
        layers: ["top", "bottom"],
      },
      { route_type: "wire", x: 5, y: 4, layer: "bottom", width: 0.1 },
    ],
  }

  expect(
    measureSignalPath({
      input: srj,
      traces: [directViaTrace],
      connectionName: "SIG_B",
      from: { x: 0, y: 0, layer: "top" },
      to: { x: 5, y: 4, layer: "bottom" },
    }),
  ).toBeCloseTo(7, 6)
})
