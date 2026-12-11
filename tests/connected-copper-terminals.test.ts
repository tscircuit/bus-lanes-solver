import { expect, test } from "bun:test"
import { getConnectedCopperTerminals } from "lib/get-connected-copper-terminals"
import type { SimpleRouteJson, Terminal, Trace } from "lib/types"

test("branch handoffs reuse connected completed barrels without dangling prefixes", () => {
  const layers = ["top", "inner1", "inner2", "bottom"]
  const terminal: Terminal = { x: -1.5, y: 0.5, layer: "inner1", layers }
  const trunk: Trace = {
    type: "pcb_trace",
    pcb_trace_id: "trunk",
    connection_name: "signal",
    route: [
      { route_type: "wire", x: -2, y: 0, layer: "top", width: 0.1 },
      { route_type: "wire", x: -1.5, y: 0.5, layer: "top", width: 0.1 },
      {
        route_type: "via",
        x: -1.5,
        y: 0.5,
        from_layer: "top",
        to_layer: "inner1",
        layers,
      },
      { route_type: "wire", x: -1.5, y: 0.5, layer: "inner1", width: 0.1 },
      { route_type: "wire", x: 1.5, y: 0.5, layer: "inner1", width: 0.1 },
      {
        route_type: "via",
        x: 1.5,
        y: 0.5,
        from_layer: "inner1",
        to_layer: "top",
        layers,
      },
      { route_type: "wire", x: 1.5, y: 0.5, layer: "top", width: 0.1 },
      { route_type: "wire", x: 2, y: 0, layer: "top", width: 0.1 },
    ],
  }
  const disconnected: Trace = {
    ...trunk,
    pcb_trace_id: "disconnected",
    route: trunk.route.map((point) => ({ ...point, x: point.x + 10 })),
  }
  const dangling: Trace = {
    ...trunk,
    pcb_trace_id: "dangling",
    route: trunk.route.slice(0, 4).map((point) => ({ ...point, y: -point.y })),
  }
  const input: SimpleRouteJson = {
    layerCount: 4,
    minTraceWidth: 0.1,
    bounds: { minX: -4, maxX: 14, minY: -2, maxY: 2 },
    connections: [
      {
        name: "signal",
        pointsToConnect: [terminal, { x: 4, y: 0, layer: "top" }],
      },
    ],
    obstacles: [-2, 2, 4, 8, 12].map((x) => ({
      componentId: `U${x}`,
      center: { x, y: 0 },
      width: 0.3,
      height: 0.3,
      layers: ["top"],
      connectedTo: ["signal"],
    })),
    traces: [trunk, disconnected, dangling],
  }
  const before = JSON.stringify(input)
  expect(
    getConnectedCopperTerminals({
      input,
      connection: input.connections[0],
      terminal,
    }),
  ).toEqual([terminal, { x: 1.5, y: 0.5, layer: "inner1", layers }])
  expect(JSON.stringify(input)).toBe(before)
})
