import { getFanoutValidationSrj } from "../lib/get-fanout-validation-srj"
import { expect, test } from "bun:test"
import {
  validateOriginalEndpointConnectivity,
  validateRoutedCopperDrc,
} from "@tscircuit/fanout-solver"
import { NativeCarrierRouter } from "../lib/native-carrier-router"
import type { SimpleRouteJson, Trace } from "../lib/types"

// A through via may cross a reserved reference pour through an antipad. Its
// two wire layers and real copper on all crossed layers must remain protected.
function routeNativeCarrier(problem: SimpleRouteJson): Trace | null {
  const router = new NativeCarrierRouter({
    input: problem,
    step: 0.1,
    history: [new Float32Array(81 * 41), new Float32Array(81 * 41)],
  })
  const search = router.route(problem.connections[0], {
    maxExpansions: 50000,
  })
  let result = search.next()
  while (!result.done) result = search.next()
  return result.value?.trace ?? null
}

test("native carrier crosses reference pours without crossing terminal pours or physical copper", () => {
  const input: SimpleRouteJson = {
    layerCount: 8,
    allowedLayers: ["inner2"],
    minTraceWidth: 0.1,
    minTraceToPadEdgeClearance: 0.1,
    minViaPadDiameter: 0.3,
    minViaHoleDiameter: 0.1,
    minBoardEdgeClearance: 0.2,
    bounds: { minX: -4, maxX: 4, minY: -2, maxY: 2 },
    connections: [
      {
        name: "DATA",
        pointsToConnect: [
          { x: -2, y: 0, layer: "top" },
          { x: 2, y: 0, layer: "top" },
        ],
      },
    ],
    obstacles: [
      ...[-2, 2].map((x, i) => ({
        type: "rect",
        shape: "circle" as const,
        componentId: `U${i + 1}`,
        center: { x, y: 0 },
        width: 0.4,
        height: 0.4,
        layers: ["top"],
        connectedTo: ["DATA"],
      })),
      ...["inner1", "inner4", "inner6"].map((layer) => ({
        type: "rect",
        isCopperPour: true,
        center: { x: 0, y: 0 },
        width: 8,
        height: 4,
        layers: [layer],
        connectedTo: ["GND"],
      })),
    ],
  }

  const original = structuredClone(input)
  const trace = routeNativeCarrier(input)
  expect(trace).not.toBeNull()
  const routedSrj = { ...input, traces: [trace!] }
  expect(
    validateOriginalEndpointConnectivity({
      inputSrj: getFanoutValidationSrj(input),
      routedSrj: getFanoutValidationSrj(routedSrj),
    }).valid,
  ).toBe(true)
  expect(
    validateRoutedCopperDrc({
      inputSrj: getFanoutValidationSrj(input),
      routedSrj: getFanoutValidationSrj(routedSrj),
      clearance: 0.1,
    }).issues,
  ).toEqual([])
  expect(input).toEqual(original)
  for (const layer of ["top", "inner2", "bottom"]) {
    const blocked = structuredClone(input)
    blocked.obstacles.push({
      type: "rect",
      isCopperPour: layer !== "bottom",
      center: { x: 0, y: 0 },
      width: 8,
      height: 4,
      layers: [layer],
      connectedTo: ["OTHER"],
    })
    expect(routeNativeCarrier(blocked)).toBeNull()
  }
})
