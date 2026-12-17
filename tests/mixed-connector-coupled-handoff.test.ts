import { getObstacleGraphics } from "../lib/get-obstacle-graphics"
import { getFanoutValidationSrj } from "../lib/get-fanout-validation-srj"
import "bun-match-svg"
import { expect, test } from "bun:test"
import { getSvgFromGraphicsObject } from "graphics-debug"
import {
  validateOriginalEndpointConnectivity,
  validateRoutedCopperDrc,
} from "@tscircuit/fanout-solver"
import { BusLanesPipelineSolver } from "../lib/bus-lanes-pipeline-solver"
import { pairCouplingReports } from "../lib/pair-coupling"
import { exteriorPairSpacingReports } from "../lib/exterior-pair-spacing"
import { pairLengthReports } from "../lib/route-lengths"
import type { SimpleRouteJson, Obstacle, Trace } from "../lib/types"

test("reversed SMT pair handoffs stay local beside remote plated connector shields", async () => {
  const input: SimpleRouteJson = {
    layerCount: 4,
    minTraceWidth: 0.095,
    minTraceToPadEdgeClearance: 0.1,
    minViaPadDiameter: 0.3,
    minViaHoleDiameter: 0.15,
    allowViaInPad: true,
    allowBlindAndBuriedVias: false,
    bounds: { minX: -12, maxX: 10, minY: -12, maxY: 10 },
    connections: ["P", "N"].map((name, i) => ({
      name,
      pointsToConnect: [
        { x: 5, y: 4 + i * 0.65, layer: "top", pcb_port_id: `${name}_source` },
        {
          x: -6,
          y: -6 - i * 0.5,
          layer: "top",
          pcb_port_id: `${name}_receiver`,
        },
      ],
    })),
    obstacles: [],
    traces: [],
    buses: [
      {
        busId: "USB",
        connectionNames: ["P", "N"],
        allowedLayers: ["inner1"],
        traceWidth: 0.095,
        maxLengthSkew: 0.15,
      },
    ],
    differentialPairs: [
      {
        connectionNames: ["P", "N"],
        traceGap: 0.1,
        lengthTolerance: 0.15,
        maxUncoupledLength: 2,
      },
    ],
  }
  for (const connection of input.connections)
    for (const [end, point] of connection.pointsToConnect.entries()) {
      const pad: Obstacle & { circuitJsonMetadata: { pcb_port_id?: string } } =
        {
          type: "rect",
          componentId: end === 0 ? "U1" : "J1",
          shape: end === 0 ? "circle" : undefined,
          center: point,
          width: end === 0 ? 0.35 : 1.14,
          height: end === 0 ? 0.35 : 0.3,
          layers: ["top"],
          connectedTo: [connection.name, point.pcb_port_id!],
          circuitJsonMetadata: { pcb_port_id: point.pcb_port_id },
        }
      input.obstacles.push(pad)
    }
  for (const y of [-10, -2])
    input.obstacles.push({
      type: "rect",
      componentId: "J1",
      center: { x: -6, y },
      width: 1.2,
      height: 1.6,
      layers: ["top", "inner1", "inner2", "bottom"],
      connectedTo: ["SHIELD"],
    })
  for (const x of [4.35, 5, 5.65])
    for (const y of [3.35, 4, 4.65, 5.3]) {
      if (x === 5 && (y === 4 || y === 4.65)) continue
      input.obstacles.push({
        type: "rect",
        componentId: "U1",
        shape: "circle",
        center: { x, y },
        width: 0.35,
        height: 0.35,
        layers: ["top"],
        connectedTo: [`unused_${x}_${y}`],
      })
    }
  for (const [i, name] of ["P", "N"].entries())
    input.obstacles.push({
      type: "rect",
      componentId: "D1",
      center: { x: 8, y: 4 + i * 0.65 },
      width: 0.3,
      height: 0.3,
      layers: ["top"],
      connectedTo: [name, `${name}_tap`],
    })
  // The connector already has supplied via-in-pad handoffs. Only the two
  // unrouted BGA escapes may change during the coupled-pair retry.
  input.traces = input.connections.map((connection) => {
    const point = connection.pointsToConnect[1]
    return {
      type: "pcb_trace",
      pcb_trace_id: `receiver_${connection.name}`,
      connection_name: connection.name,
      source_trace_id: connection.name,
      route: [
        {
          route_type: "wire",
          x: point.x,
          y: point.y,
          layer: "top",
          width: 0.095,
        },
        {
          route_type: "via",
          x: point.x,
          y: point.y,
          from_layer: "top",
          to_layer: "inner1",
          layers: ["top", "inner1", "inner2", "bottom"],
          via_diameter: 0.3,
          via_hole_diameter: 0.15,
        },
        {
          route_type: "wire",
          x: point.x,
          y: point.y,
          layer: "inner1",
          width: 0.095,
        },
      ],
    } as Trace
  })
  for (const connection of input.connections)
    connection.pointsToConnect[1] = {
      ...connection.pointsToConnect[1],
      layer: "inner1",
      layers: ["inner1"],
    }
  const before = structuredClone(input)
  const solver = new BusLanesPipelineSolver(input, {
    smoothTuning: true,
    denseSearch: true,
    reserveEscapeSites: "auto",
    maxRoutingTimeMs: 120_000,
  })
  solver.solve()
  expect({ solved: solver.solved, error: solver.error }).toMatchObject({
    solved: true,
  })
  const traces = solver.traces
  expect(traces).toHaveLength(2)
  expect(
    traces.flatMap((trace) =>
      trace.route.filter((point) => point.route_type === "via"),
    ),
  ).toHaveLength(2)
  const routed = { ...input, traces: [...input.traces, ...traces] }
  expect(
    validateOriginalEndpointConnectivity({
      inputSrj: getFanoutValidationSrj(input),
      routedSrj: getFanoutValidationSrj(routed),
    }).valid,
  ).toBe(true)
  expect(
    validateRoutedCopperDrc({
      inputSrj: getFanoutValidationSrj(input),
      routedSrj: getFanoutValidationSrj(routed),
      clearance: 0.1,
      allowBlindAndBuriedVias: false,
    }).valid,
  ).toBe(true)
  expect(pairLengthReports(input, traces)[0].matched).toBe(true)
  expect(pairCouplingReports(input, traces)[0].matched).toBe(true)
  expect(exteriorPairSpacingReports(input, traces)[0].matched).toBe(true)
  expect(input).toEqual(before)
  const pads = getObstacleGraphics(input.obstacles)
  await expect(
    getSvgFromGraphicsObject({
      title:
        "2/2 mixed-connector signals; skew, coupling, connectivity and DRC passed",
      rects: pads.rects,
      lines: [
        ...routed.traces.flatMap((trace) =>
          trace.route.flatMap((point, i) => {
            const previous = trace.route[i - 1]
            if (
              point.route_type !== "wire" ||
              previous?.route_type !== "wire" ||
              point.layer !== previous.layer
            )
              return []
            return [
              {
                points: [previous, point],
                strokeColor: trace.connection_name === "P" ? "#e80" : "#36c",
                strokeWidth: point.width,
              },
            ]
          }),
        ),
      ],
      circles: [
        ...pads.circles,
        ...routed.traces.flatMap((trace) =>
          trace.route
            .filter((point) => point.route_type === "via")
            .map((point) => ({ center: point, radius: 0.15, fill: "#45d" })),
        ),
      ],
    }),
  ).toMatchSvgSnapshot(import.meta.path)
}, 120_000)
