import "bun-match-svg"
import { getSvgFromGraphicsObject } from "graphics-debug"
import { expect, test } from "bun:test"
import { BusLanesPipelineSolver } from "../lib"
import { pinnedNativeBusesEligible } from "../lib/route-pinned-native-buses"
import { expectCompletedRoutingWithSuppliedCopper } from "./fixtures/expect-completed-routing"
import type { Connection, SimpleRouteJson } from "../lib/types"

test("pinned native buses retain and avoid prior foreign plane escapes", async () => {
  const fixed: Connection = {
    name: "GND_DROP",
    netConnectionName: "GND",
    pointsToConnect: [
      { x: 0, y: -0.5, layer: "top" },
      { x: 0, y: 0.5, layer: "inner1" },
    ],
  }
  const input: SimpleRouteJson = {
    layerCount: 4,
    minTraceWidth: 0.1,
    minTraceToPadEdgeClearance: 0.1,
    minViaPadDiameter: 0.3,
    minViaHoleDiameter: 0.1,
    bounds: { minX: -5, maxX: 5, minY: -3, maxY: 3 },
    connections: [-0.8, 0.8].map((y, i) => ({
      name: `DATA${i}`,
      pointsToConnect: [
        { x: -3, y, layer: "top" },
        { x: 3, y, layer: "top" },
      ],
    })),
    buses: [
      {
        busId: "DATA",
        connectionNames: ["DATA0", "DATA1"],
        allowedLayers: ["bottom"],
        minLength: 6,
        maxLength: 10,
        maxLengthSkew: 4,
      },
    ],
    obstacles: [-3, 3].flatMap((x, i) =>
      [-0.8, 0.8].flatMap((y, j) =>
        [0, 0.8].map((offset, k) => ({
          type: "rect",
          shape: "circle" as const,
          componentId: `U${i}`,
          center: { x: x + (i ? 1 : -1) * offset, y },
          width: 0.4,
          height: 0.4,
          layers: ["top"],
          connectedTo: k === 0 ? [`DATA${j}`] : [],
        })),
      ),
    ),
    traces: [
      {
        type: "pcb_trace",
        pcb_trace_id: "native_ground_drop",
        connection_name: "GND_DROP",
        source_trace_id: "GND_DROP",
        route: [
          { route_type: "wire", x: 0, y: -0.5, layer: "top", width: 0.1 },
          { route_type: "wire", x: 0, y: 0, layer: "top", width: 0.1 },
          {
            route_type: "via",
            x: 0,
            y: 0,
            from_layer: "top",
            to_layer: "inner1",
            layers: ["top", "inner1", "inner2", "bottom"],
            via_diameter: 0.3,
            via_hole_diameter: 0.1,
          },
          { route_type: "wire", x: 0, y: 0, layer: "inner1", width: 0.1 },
          { route_type: "wire", x: 0, y: 0.5, layer: "inner1", width: 0.1 },
        ],
      },
    ],
  }
  const before = structuredClone(input)
  expect(pinnedNativeBusesEligible(input)).toBe(true)
  const solver = new BusLanesPipelineSolver(input, {
    singleCarrier: { fixedConnections: [fixed] },
  })
  expect(solver.phase).toBe("native_group_escapes")
  solver.solve()
  expectCompletedRoutingWithSuppliedCopper(solver, {
    original: before,
    suppliedConnections: [fixed],
  })
  expect(solver.getOutput().traces?.[0]).toEqual(before.traces![0])
  expect(
    pinnedNativeBusesEligible({
      ...input,
      traces: [{ ...input.traces![0], connection_name: "DATA0" }],
    }),
  ).toBe(false)
  expect(input).toEqual(before)
  await expect(
    getSvgFromGraphicsObject({
      title:
        "2/2 native pinned routes; prior ground escape preserved; connectivity and DRC passed",
      lines: solver.getOutput().traces!.flatMap((trace) =>
        trace.route.flatMap((point, i) => {
          const previous = trace.route[i - 1]
          return point.route_type === "wire" &&
            previous?.route_type === "wire" &&
            point.layer === previous.layer
            ? [
                {
                  points: [previous, point],
                  strokeColor:
                    trace.connection_name === "GND_DROP"
                      ? "#222"
                      : point.layer === "top"
                        ? "#e90"
                        : "#45d",
                  strokeWidth: point.width,
                },
              ]
            : []
        }),
      ),
      circles: solver
        .getOutput()
        .traces!.flatMap((trace) =>
          trace.route
            .filter((point) => point.route_type === "via")
            .map((point) => ({
              center: point,
              radius: 0.15,
              fill: trace.connection_name === "GND_DROP" ? "#222" : "#45d",
            })),
        ),
    }),
  ).toMatchSvgSnapshot(import.meta.path)
}, 30000)
