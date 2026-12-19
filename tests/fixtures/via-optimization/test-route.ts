import type { Connection, SimpleRouteJson, Trace } from "../../../lib/types"
import { via } from "./via"
import { wire } from "./wire"

export function testRoute(endLayer: string) {
  const start = { ...wire([0, 0]), start_pcb_port_id: "signal_a" }
  const end = { ...wire([10, 0], endLayer), end_pcb_port_id: "signal_b" }
  const route: Trace["route"] = [
    start,
    wire([2, 0]),
    via([2, 0], "top"),
    wire([2, 0], "bottom"),
    wire([4, 0], "bottom"),
    via([4, 0], "bottom"),
    wire([4, 0]),
    wire([6, 0]),
    via([6, 0], "top"),
    wire([6, 0], "bottom"),
    ...(endLayer === "top"
      ? [wire([8, 0], "bottom"), via([8, 0], "bottom"), wire([8, 0])]
      : []),
    end,
  ]
  const signal: Connection = {
    name: "signal",
    pointsToConnect: [
      { x: start.x, y: start.y, layer: start.layer, pcb_port_id: "signal_a" },
      { x: end.x, y: end.y, layer: end.layer, pcb_port_id: "signal_b" },
    ],
  }
  return {
    layerCount: 2,
    minTraceWidth: 0.15,
    minViaPadDiameter: 0.3,
    minViaHoleDiameter: 0.15,
    minTraceToPadEdgeClearance: 0.1,
    bounds: { minX: -1, maxX: 11, minY: -3, maxY: 3 },
    connections: [signal],
    obstacles: [
      {
        center: { x: 3, y: 0 },
        width: 0.8,
        height: 0.8,
        layers: ["top"],
        connectedTo: [],
      },
      {
        center: { x: 5, y: 0 },
        width: 0.8,
        height: 0.8,
        layers: ["bottom"],
        connectedTo: [],
      },
    ],
    traces: [
      {
        type: "pcb_trace" as const,
        connection_name: "signal",
        pcb_trace_id: "signal",
        route,
      },
    ],
  } satisfies SimpleRouteJson
}
