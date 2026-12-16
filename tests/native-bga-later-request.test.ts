import { expect, test } from "bun:test"
import { prepareNativeBgaSignals } from "../lib/prepare-native-bga-signals"
import type { SimpleRouteJson, Trace } from "../lib/types"

const input: SimpleRouteJson = {
  layerCount: 4,
  minTraceWidth: 0.1,
  minViaPadDiameter: 0.35,
  minViaHoleDiameter: 0.15,
  defaultObstacleMargin: 0.1,
  bounds: { minX: -5, maxX: 5, minY: -5, maxY: 5 },
  connections: [
    {
      name: "BUS",
      pointsToConnect: [
        { x: -1, y: -1, layer: "top", pcb_port_id: "BUS_1" },
        { x: 1, y: -1, layer: "top", pcb_port_id: "BUS_2" },
      ],
    },
  ],
  obstacles: [
    { x: -1, y: -1, pcb_port_id: "BUS_1" },
    { x: 1, y: -1, pcb_port_id: "BUS_2" },
    { x: -1, y: 1, pcb_port_id: "LATER_1" },
    { x: 1, y: 1, pcb_port_id: "LATER_2" },
  ].map(({ x, y, pcb_port_id }) => ({
    type: "rect",
    shape: "circle",
    componentId: "U1",
    center: { x, y },
    width: 0.3,
    height: 0.3,
    layers: ["top"],
    connectedTo: [pcb_port_id],
  })),
  pendingRoutingAccess: [
    {
      connections: [
        {
          name: "LATER",
          pointsToConnect: [
            { x: -1, y: 1, layer: "top", pcb_port_id: "LATER_1" },
            { x: 1, y: 1, layer: "top", pcb_port_id: "LATER_2" },
          ],
        },
      ],
    },
  ],
}

test("native BGA preparation preserves actual later terminals and rules", (): void => {
  const request = structuredClone(input)
  const supplied: Trace = {
    type: "pcb_trace",
    pcb_trace_id: "matched",
    connection_name: "MATCHED",
    route: [-2, -1].map((x) => ({
      route_type: "wire",
      x,
      y: 1,
      layer: "top",
      width: 0.1,
    })),
  }
  request.connections.push({
    name: "MATCHED",
    netConnectionName: "LATER",
    pointsToConnect: [
      { x: -2, y: 1, layer: "top", pcb_port_id: "MATCHED_PORT" },
      { x: -1, y: 1, layer: "top", pcb_port_id: "LATER_1" },
    ],
  })
  const before = structuredClone(request)
  const prepared = prepareNativeBgaSignals({
    native: request,
    previous: {
      native: request,
      pending: request,
      retained: [supplied],
      traces: [],
      escapes: [],
    },
    terminalRouting: "reserve_vias",
  })
  expect(prepared).not.toBeNull()
  const [routing] = prepared!.solver.getConstructorParams()
  expect(
    routing.board.connections.map((connection) => connection.name),
  ).toEqual(["BUS", "LATER"])
  expect(routing.board.connections[1].pointsToConnect).toEqual([
    ...request.pendingRoutingAccess![0].connections[0].pointsToConnect,
    request.connections[1].pointsToConnect[0],
  ])
  expect(routing.pointPairs).toBeUndefined()
  expect(request).toEqual(before)
})
