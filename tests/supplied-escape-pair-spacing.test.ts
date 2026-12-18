import "bun-match-svg"
import { expect, test } from "bun:test"
import { getSvgFromGraphicsObject } from "graphics-debug"
import {
  validateOriginalEndpointConnectivity,
  validateRoutedCopperDrc,
} from "@tscircuit/fanout-solver"
import { exteriorPairSpacingReports } from "../lib/exterior-pair-spacing"
import { getFanoutValidationSrj } from "../lib/get-fanout-validation-srj"
import type { SimpleRouteJson, Trace, Via, Wire } from "../lib/types"

const wire = (x: number, y: number, layer = "inner1"): Wire => ({
  route_type: "wire",
  x,
  y,
  layer,
  width: 0.1,
})
const via = (
  x: number,
  y: number,
  from_layer: string,
  to_layer: string,
): Via => ({
  route_type: "via",
  x,
  y,
  from_layer,
  to_layer,
  layers: ["top", "inner1", "inner2", "bottom"],
  via_diameter: 0.3,
  via_hole_diameter: 0.1,
})
const rail = (name: string, side: number): Trace => ({
  type: "pcb_trace",
  pcb_trace_id: name,
  connection_name: name,
  route: [
    wire(-5, side * 0.3, "top"),
    wire(-4.5, side * 0.3, "top"),
    via(-4.5, side * 0.3, "top", "inner1"),
    wire(-4.5, side * 0.3),
    wire(-4.3, side * 0.1),
    wire(4.3, side * 0.1),
    wire(4.5, side * 0.3),
    via(4.5, side * 0.3, "inner1", "top"),
    wire(4.5, side * 0.3, "top"),
    wire(5, side * 0.3, "top"),
  ],
})
const supplied = (x: number): Trace => ({
  type: "pcb_trace",
  pcb_trace_id: "C",
  connection_name: "C",
  route: [
    wire(-5, 1, "top"),
    wire(-x, 1, "top"),
    via(-x, 1, "top", "inner2"),
    wire(-x, 1, "inner2"),
    wire(x, 1, "inner2"),
    via(x, 1, "inner2", "top"),
    wire(x, 1, "top"),
    wire(5, 1, "top"),
  ],
})

test("supplied local escapes give the same pair-spacing result as the identical complete copper", async () => {
  const input: SimpleRouteJson = {
    layerCount: 4,
    minTraceWidth: 0.1,
    minTraceToPadEdgeClearance: 0.1,
    minViaPadDiameter: 0.3,
    minViaHoleDiameter: 0.1,
    bounds: { minX: -7, maxX: 7, minY: -2, maxY: 3 },
    connections: [
      {
        name: "P",
        pointsToConnect: [
          { x: -5, y: 0.3, layer: "top" },
          { x: 5, y: 0.3, layer: "top" },
        ],
      },
      {
        name: "N",
        pointsToConnect: [
          { x: -5, y: -0.3, layer: "top" },
          { x: 5, y: -0.3, layer: "top" },
        ],
      },
      {
        name: "C",
        pointsToConnect: [
          { x: -5, y: 1, layer: "top" },
          { x: 5, y: 1, layer: "top" },
        ],
      },
    ],
    differentialPairs: [
      { connectionNames: ["P", "N"], traceGap: 0.1, lengthTolerance: 0.1 },
    ],
    obstacles: [-5, 5].flatMap((x, index) =>
      [
        { name: "P", y: 0.3 },
        { name: "N", y: -0.3 },
        { name: "C", y: 1 },
      ].map((pad) => ({
        type: "rect",
        shape: "circle",
        componentId: `package_${index}`,
        center: { x, y: pad.y },
        width: 0.4,
        height: 0.4,
        layers: ["top"],
        connectedTo: [pad.name],
      })),
    ),
  }
  const pair = [rail("P", 1), rail("N", -1)]
  const completed = supplied(4.6)
  const before = structuredClone({ input, pair, completed })
  const whole = exteriorPairSpacingReports(input, [...pair, completed])
  const staged = exteriorPairSpacingReports(
    { ...input, traces: [completed] },
    pair,
  )
  expect(whole.every((report) => report.applicable && report.matched)).toBe(
    true,
  )
  expect(staged).toEqual(whole)
  const remote = supplied(3)
  expect(
    exteriorPairSpacingReports(input, [...pair, remote]).every(
      (report) => report.matched,
    ),
  ).toBe(false)
  expect(
    exteriorPairSpacingReports({ ...input, traces: [remote] }, pair),
  ).toEqual(exteriorPairSpacingReports(input, [...pair, remote]))
  const inputSrj = getFanoutValidationSrj(input)
  const routedSrj = getFanoutValidationSrj({
    ...input,
    traces: [...pair, completed],
  })
  expect(
    validateOriginalEndpointConnectivity({ inputSrj, routedSrj }).valid,
  ).toBe(true)
  expect(
    validateRoutedCopperDrc({ inputSrj, routedSrj, clearance: 0.1 }).valid,
  ).toBe(true)
  expect({ input, pair, completed }).toEqual(before)
  await expect(
    getSvgFromGraphicsObject({
      texts: [
        {
          x: -6,
          y: 2,
          text: "3/3 connected, DRC clear; staged and complete pair checks agree",
          color: "#111827",
          fontSize: 0.3,
          anchorSide: "bottom_left",
        },
      ],
      rects: input.obstacles.map((pad) => ({
        center: pad.center,
        width: pad.width,
        height: pad.height,
        fill: "#ddd",
        stroke: "#999",
      })),
      lines: [
        { points: pair[0].route, strokeColor: "#2563eb", strokeWidth: 0.1 },
        { points: pair[1].route, strokeColor: "#9333ea", strokeWidth: 0.1 },
        { points: completed.route, strokeColor: "#ea580c", strokeWidth: 0.1 },
      ],
    }),
  ).toMatchSvgSnapshot(import.meta.path)
})
