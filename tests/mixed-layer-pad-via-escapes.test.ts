import { getFanoutValidationSrj } from "../lib/get-fanout-validation-srj"
import "bun-match-svg"
import { expect, test } from "bun:test"
import { getSvgFromGraphicsObject } from "graphics-debug"
import {
  validateOriginalEndpointConnectivity,
  validateRoutedCopperDrc,
} from "@tscircuit/fanout-solver"
import { initialSignalDogbones } from "../lib/initial-signal-dogbones"
import type { SimpleRouteJson } from "../lib/types"

test("a terminal already on the carrier keeps its pad and needs no same-layer via", async () => {
  const input: SimpleRouteJson = {
    layerCount: 4,
    allowedLayers: ["bottom"],
    allowViaInPad: true,
    minTraceWidth: 0.1,
    minTraceToPadEdgeClearance: 0.1,
    minViaPadDiameter: 0.3,
    minViaHoleDiameter: 0.1,
    bounds: { minX: -2, maxX: 2, minY: -2, maxY: 2 },
    connections: [
      {
        name: "REF",
        pointsToConnect: [
          { x: 0, y: 0, layer: "top", pcb_port_id: "BALL" },
          { x: 1, y: 0, layer: "bottom", pcb_port_id: "REMOTE_CAP" },
          { x: 0, y: 0, layer: "bottom", pcb_port_id: "CAP" },
        ],
      },
    ],
    buses: [
      { busId: "REF", connectionNames: ["REF"], allowedLayers: ["bottom"] },
    ],
    obstacles: [-0.8, 0, 0.8].flatMap((x) =>
      [-0.8, 0, 0.8].map((y) => ({
        type: "rect",
        shape: "circle" as const,
        componentId: "U1",
        center: { x, y },
        width: 0.4,
        height: 0.4,
        layers: ["top"],
        connectedTo: x === 0 && y === 0 ? ["REF", "BALL"] : [],
      })),
    ),
  }
  input.obstacles.push({
    type: "rect",
    componentId: "C1",
    center: { x: 0, y: 0 },
    width: 0.3,
    height: 0.3,
    layers: ["bottom"],
    connectedTo: ["REF", "CAP"],
  })
  input.obstacles.push({
    type: "rect",
    componentId: "C2",
    center: { x: 1, y: 0 },
    width: 0.3,
    height: 0.3,
    layers: ["bottom"],
    connectedTo: ["REF", "REMOTE_CAP"],
  })
  input.traces = [
    {
      type: "pcb_trace",
      pcb_trace_id: "supplied_reference_copper",
      connection_name: "REF",
      route: [
        { route_type: "wire", x: 0, y: 0, layer: "bottom", width: 0.1 },
        { route_type: "wire", x: 1, y: 0, layer: "bottom", width: 0.1 },
      ],
    },
  ]
  const r = 0.252
  for (const [minX, maxX, minY, maxY] of [
    [-2, 2, -2, -r],
    [-2, 2, r, 2],
    [-2, -r, -r, r],
    [1 + r, 2, -r, r],
  ])
    input.obstacles.push({
      type: "rect",
      center: { x: (minX + maxX) / 2, y: (minY + maxY) / 2 },
      width: maxX - minX,
      height: maxY - minY,
      layers: ["bottom"],
      connectedTo: ["OTHER"],
    })
  const before = structuredClone(input)
  const result = initialSignalDogbones(
    input,
    {
      targetLayers: new Map([["REF", "bottom"]]),
      viaDiameter: 0.3,
      viaHoleDiameter: 0.1,
      traceWidth: 0.1,
      clearance: 0.1,
    },
    0,
  )
  expect(result.traces).toHaveLength(1)
  const vias = result.traces.flatMap((trace) =>
    trace.route.filter((point) => point.route_type === "via"),
  )
  expect(vias).toHaveLength(1)
  expect(vias[0]).toMatchObject({ from_layer: "top", to_layer: "bottom" })
  expect(result.connections[0].pointsToConnect[1]).toEqual(
    before.connections[0].pointsToConnect[1],
  )
  expect(
    validateOriginalEndpointConnectivity({
      inputSrj: getFanoutValidationSrj(input),
      routedSrj: getFanoutValidationSrj({
        ...input,
        traces: [...input.traces!, ...result.traces],
      }),
    }).valid,
  ).toBe(true)
  expect(
    validateRoutedCopperDrc({
      inputSrj: getFanoutValidationSrj(input),
      routedSrj: getFanoutValidationSrj({
        ...input,
        traces: [...input.traces!, ...result.traces],
      }),
      clearance: 0.1,
      allowBlindAndBuriedVias: false,
    }).valid,
  ).toBe(true)
  expect(input).toEqual(before)
  await expect(
    getSvgFromGraphicsObject({
      title:
        "1/1 native reference connection; one TOP-to-BOTTOM via; no redundant carrier via",
      lines: input.traces!.map((trace) => ({
        points: trace.route,
        strokeColor: "#36c",
        strokeWidth: 0.1,
      })),
      circles: [
        { center: { x: 1, y: 0 }, radius: 0.15, fill: "#36c" },
        { center: vias[0], radius: 0.2, fill: "#fa0" },
        { center: vias[0], radius: 0.15, fill: "#36c" },
        { center: vias[0], radius: 0.05, fill: "white" },
      ],
      points: [
        { x: 0, y: -0.4, label: "One plated connection: ball to capacitor" },
      ],
    }),
  ).toMatchSvgSnapshot(import.meta.path)
})
