import { getFanoutValidationSrj } from "../lib/get-fanout-validation-srj"
import "bun-match-svg"
import { expect, test } from "bun:test"
import { getSvgFromGraphicsObject } from "graphics-debug"
import {
  validateOriginalEndpointConnectivity,
  validateRoutedCopperDrc,
} from "@tscircuit/fanout-solver"
import { BusLanesSolver } from "../lib/bus-lanes-solver"
import { initialSignalDogbones } from "../lib/initial-signal-dogbones"
import { joinSignalEscapes } from "../lib/join-signal-escapes"
import { pairCouplingReports } from "../lib/pair-coupling"
import { exteriorPairSpacingReports } from "../lib/exterior-pair-spacing"
import { pairLengthReports } from "../lib/route-lengths"
import type { SimpleRouteJson, Trace } from "../lib/types"

test("SMT pair handoffs stay local beside remote plated connector shields", async () => {
  const input: SimpleRouteJson = {
    layerCount: 4,
    minTraceWidth: 0.095,
    minTraceToPadEdgeClearance: 0.1,
    minViaPadDiameter: 0.3,
    minViaHoleDiameter: 0.1,
    allowViaInPad: true,
    allowBlindAndBuriedVias: false,
    bounds: { minX: -12, maxX: 10, minY: -10, maxY: 10 },
    connections: ["P", "N"].map((name, i) => ({
      name,
      pointsToConnect: [
        { x: 5, y: 1 + i * 0.65, layer: "top" },
        { x: -6, y: -1 + i * 0.5, layer: "top" },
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
    for (const [end, point] of connection.pointsToConnect.entries())
      input.obstacles.push({
        type: "rect",
        componentId: end === 0 ? "U1" : "J1",
        center: point,
        width: 0.3,
        height: 0.3,
        layers: ["top"],
        connectedTo: [connection.name],
      })
  for (const y of [-4, 2])
    input.obstacles.push({
      type: "rect",
      componentId: "J1",
      center: { x: -6, y },
      width: 8,
      height: 1.6,
      layers: ["top", "inner1", "inner2", "bottom"],
      connectedTo: ["SHIELD"],
    })
  const before = structuredClone(input)
  const escapes = initialSignalDogbones(
    input,
    {
      targetLayers: new Map([
        ["P", "inner1"],
        ["N", "inner1"],
      ]),
      viaDiameter: 0.3,
      viaHoleDiameter: 0.1,
      traceWidth: 0.095,
      clearance: 0.1,
      allowNonAdjacentBoundarySites: true,
      holeToHoleClearance: 0.2,
      boardEdgeClearance: 0.2,
    },
    0,
  )
  const escapedConnections =
    escapes.connections as SimpleRouteJson["connections"]
  const escapedTraces = escapes.traces as Trace[]
  const solver = BusLanesSolver.forPairVariant({
    input: {
      ...input,
      connections: escapedConnections,
      traces: escapedTraces,
    },
    options: {
      smoothTuning: true,
      denseSearch: true,
      maxSearchIterations: 10000,
    },
    variant: 0,
  })
  solver.solve()
  expect(solver.solved).toBe(true)
  const traces = solver.traces.map((trace) =>
    joinSignalEscapes(
      trace,
      escapedTraces.filter(
        (escape) => escape.connection_name === trace.connection_name,
      ),
    ),
  )
  expect(traces).toHaveLength(2)
  const routed = { ...input, traces }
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
  await expect(
    getSvgFromGraphicsObject({
      title:
        "2/2 mixed-connector signals; skew, coupling, connectivity and DRC passed",
      lines: [
        ...input.obstacles
          .filter((obstacle) => obstacle.connectedTo.includes("SHIELD"))
          .map((obstacle) => ({
            points: [
              { x: obstacle.center.x - 4, y: obstacle.center.y },
              { x: obstacle.center.x + 4, y: obstacle.center.y },
            ],
            strokeColor: "#888",
            strokeWidth: 1.6,
          })),
        ...traces.flatMap((trace) =>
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
      circles: traces.flatMap((trace) =>
        trace.route
          .filter((point) => point.route_type === "via")
          .map((point) => ({ center: point, radius: 0.15, fill: "#45d" })),
      ),
    }),
  ).toMatchSvgSnapshot(import.meta.path)
})
