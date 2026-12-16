import { getFanoutValidationSrj } from "../lib/get-fanout-validation-srj"
import "bun-match-svg"
import { expect, test } from "bun:test"
import { getSvgFromGraphicsObject } from "graphics-debug"
import {
  validateOriginalEndpointConnectivity,
  validateRoutedCopperDrc,
} from "@tscircuit/fanout-solver"
import { NativeCarrierRouter } from "../lib/native-carrier-router"
import type { SimpleRouteJson } from "../lib/types"

test("overlapping package fields keep distinct manufactured carrier vias", async () => {
  const input: SimpleRouteJson = {
    layerCount: 4,
    allowedLayers: ["inner1"],
    allowViaInPad: true,
    minTraceWidth: 0.1,
    minTraceToPadEdgeClearance: 0.1,
    minViaPadDiameter: 0.3,
    minViaHoleDiameter: 0.1,
    minViaHoleEdgeToViaHoleEdgeClearance: 0.2,
    bounds: { minX: -3, maxX: 3, minY: -2, maxY: 2 },
    connections: [
      {
        name: "DATA",
        pointsToConnect: [
          { x: -1, y: 0, layer: "top" },
          { x: 1, y: 0, layer: "top" },
        ],
      },
    ],
    obstacles: [-1, 1].map((x, i) => ({
      type: "rect",
      shape: "circle" as const,
      componentId: `U${i}`,
      center: { x, y: 0 },
      width: 0.4,
      height: 0.4,
      layers: ["top"],
      connectedTo: ["DATA"],
    })),
  }
  const before = structuredClone(input)
  const router = new NativeCarrierRouter({
    input: input,
    step: 0.1,
    history: [new Float32Array(61 * 41), new Float32Array(61 * 41)],
  })
  const work = router.route(input.connections[0], { maxExpansions: 10000 })
  let result = work.next()
  while (!result.done) result = work.next()
  const trace = result.value!.trace
  const vias = trace.route.filter((p) => p.route_type === "via")
  expect(vias).toHaveLength(2)
  expect(
    Math.hypot(vias[0].x - vias[1].x, vias[0].y - vias[1].y),
  ).toBeGreaterThanOrEqual(0.3 - 1e-8)
  const routed = { ...input, traces: [trace] }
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
  expect(input).toEqual(before)
  await expect(
    getSvgFromGraphicsObject({
      title: "1/1 native carrier; distinct through vias and copper DRC passed",
      circles: vias.map((p) => ({ center: p, radius: 0.15, fill: "#45d" })),
      lines: trace.route.flatMap((p, i) => {
        const q = trace.route[i - 1]
        return p.route_type === "wire" &&
          q?.route_type === "wire" &&
          q.layer === p.layer
          ? [
              {
                points: [q, p],
                strokeColor: p.layer === "top" ? "#e90" : "#45d",
                strokeWidth: p.width,
              },
            ]
          : []
      }),
    }),
  ).toMatchSvgSnapshot(import.meta.path)
})
