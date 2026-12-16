import { expect, test } from "bun:test"
import { canonicalConnectivityTrace } from "../lib/connectivity-geometry"
import type { SimpleRouteJson, Trace } from "../lib/types"
import { fixedCopper } from "../lib/vector-scene"

test("coincident stacked vias and nonzero loops are preserved by canonicalConnectivityTrace", () => {
  const srj: SimpleRouteJson = {
    layerCount: 4,
    allowBlindAndBuriedVias: true,
    minTraceWidth: 0.1,
    bounds: { minX: -10, maxX: 10, minY: -10, maxY: 10 },
    connections: [],
    obstacles: [],
  }
  const stacked: Trace = {
    type: "pcb_trace",
    pcb_trace_id: "stacked",
    connection_name: "c1",
    route: [
      { route_type: "wire", x: 0, y: 0, layer: "top", width: 0.1 },
      { route_type: "wire", x: 1, y: 0, layer: "top", width: 0.1 },
      {
        route_type: "via",
        x: 1,
        y: 0,
        from_layer: "top",
        to_layer: "inner1",
        layers: ["top", "inner1"],
      },
      { route_type: "wire", x: 1, y: 0, layer: "inner1", width: 0.1 },
      {
        route_type: "via",
        x: 1,
        y: 0,
        from_layer: "inner1",
        to_layer: "bottom",
        layers: ["inner1", "bottom"],
      },
      { route_type: "wire", x: 1, y: 0, layer: "bottom", width: 0.1 },
      { route_type: "wire", x: 2, y: 0, layer: "bottom", width: 0.1 },
    ],
  }
  const normalizedStacked = canonicalConnectivityTrace({
    input: srj,
    connection: {
      name: "c1",
      pointsToConnect: [
        { x: 0, y: 0, layer: "top" },
        { x: 2, y: 0, layer: "bottom" },
      ],
    },
    trace: stacked,
  })
  expect(
    normalizedStacked.route.filter((pt) => pt.route_type === "via"),
  ).toHaveLength(2)
  expect(() =>
    fixedCopper({ ...srj, traces: [normalizedStacked] }),
  ).not.toThrow()

  const loopTrace: Trace = {
    ...stacked,
    pcb_trace_id: "loop_trace",
    route: [
      { route_type: "wire", x: 0, y: 0, layer: "top", width: 0.1 },
      { route_type: "wire", x: 1, y: 0, layer: "top", width: 0.1 },
      {
        route_type: "via",
        x: 1,
        y: 0,
        from_layer: "top",
        to_layer: "inner1",
        layers: ["top", "inner1"],
      },
      { route_type: "wire", x: 1, y: 0, layer: "inner1", width: 0.1 },
      { route_type: "wire", x: 2, y: 0, layer: "inner1", width: 0.1 },
      { route_type: "wire", x: 2, y: 1, layer: "inner1", width: 0.1 },
      { route_type: "wire", x: 1, y: 1, layer: "inner1", width: 0.1 },
      { route_type: "wire", x: 1, y: 0, layer: "inner1", width: 0.1 },
      {
        route_type: "via",
        x: 1,
        y: 0,
        from_layer: "inner1",
        to_layer: "top",
        layers: ["top", "inner1"],
      },
      { route_type: "wire", x: 1, y: 0, layer: "top", width: 0.1 },
      { route_type: "wire", x: 2, y: 0, layer: "top", width: 0.1 },
    ],
  }
  const normalizedLoop = canonicalConnectivityTrace({
    input: srj,
    connection: {
      name: "c1",
      pointsToConnect: [
        { x: 0, y: 0, layer: "top" },
        { x: 2, y: 0, layer: "top" },
      ],
    },
    trace: loopTrace,
  })
  expect(
    normalizedLoop.route.some(
      (pt) => pt.route_type === "wire" && pt.layer === "inner1",
    ),
  ).toBe(true)
})
