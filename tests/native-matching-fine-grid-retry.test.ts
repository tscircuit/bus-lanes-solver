import { getFanoutValidationSrj } from "../lib/get-fanout-validation-srj"
import { expect, test } from "bun:test"
import { matchNativeCarrierSignals } from "../lib/match-native-carrier-signals"
import {
  validateOriginalEndpointConnectivity,
  validateRoutedCopperDrc,
} from "@tscircuit/fanout-solver"
import type { SimpleRouteJson, Trace } from "../lib/types"

test("native matching retries its finer grid when coarse nodes miss legal through-via sites", () => {
  const input: SimpleRouteJson = {
    layerCount: 4,
    allowedLayers: ["inner1"],
    minTraceWidth: 0.1,
    minTraceToPadEdgeClearance: 0.1,
    minViaPadDiameter: 0.3,
    minViaHoleDiameter: 0.1,
    bounds: { minX: -4, maxX: 4, minY: -3, maxY: 3 },
    connections: [
      {
        name: "SIGNAL",
        pointsToConnect: [
          { x: -2, y: 0, layer: "top" },
          { x: 2, y: 0, layer: "top" },
        ],
      },
    ],
    obstacles: [-2, 2].map((x, i) => ({
      type: "rect",
      shape: "circle" as const,
      componentId: `U${i}`,
      center: { x, y: 0 },
      width: 0.4,
      height: 0.4,
      layers: ["top"],
      connectedTo: ["SIGNAL"],
    })),
  }
  for (const [minX, maxX, minY, maxY] of [
    [-4, 4, -3, 0.09],
    [-4, 4, 0.61, 3],
    [-4, -2.61, 0.09, 0.61],
    [-2.09, 2.09, 0.09, 0.61],
    [2.61, 4, 0.09, 0.61],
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
  const search = matchNativeCarrierSignals(input, [], {
    gridStep: 0.1,
    fineGridStep: 0.05,
    maxPasses: 2,
    maxLocalPasses: 2,
    maxExpansionsPerRoute: 100000,
  })
  let result = search.next(),
    steps = 0
  try {
    while (!result.done && steps++ < 10000) result = search.next()
    expect(result.done).toBe(true)
    expect(result.value).not.toBeNull()
    const traces = result.value as Trace[]
    expect(traces).toHaveLength(1)
    const vias = traces[0].route.filter((p) => p.route_type === "via")
    expect(vias).toHaveLength(2)
    for (const via of vias) {
      expect(Math.abs(via.x)).toBeCloseTo(2.35, 7)
      expect(via.y).toBeCloseTo(0.35, 7)
    }
    expect(
      validateOriginalEndpointConnectivity({
        inputSrj: getFanoutValidationSrj(input),
        routedSrj: getFanoutValidationSrj({ ...input, traces }),
      }).valid,
    ).toBe(true)
    expect(
      validateRoutedCopperDrc({
        inputSrj: getFanoutValidationSrj(input),
        routedSrj: getFanoutValidationSrj({ ...input, traces }),
        clearance: 0.1,
        allowBlindAndBuriedVias: false,
      }).valid,
    ).toBe(true)
    expect(input).toEqual(before)
  } finally {
    if (!result.done) search.return(null)
  }
})
