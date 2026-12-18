import { getFanoutValidationSrj } from "../lib/get-fanout-validation-srj"
import { expect, test } from "bun:test"
import {
  validateOriginalEndpointConnectivity,
  validateRoutedCopperDrc,
} from "@tscircuit/fanout-solver"
import { planNativePairedCarriers } from "../lib/plan-native-paired-carriers"
import { pairCouplingReports } from "../lib/pair-coupling"
import { pairLengthReports } from "../lib/route-lengths"
import type { SimpleRouteJson, Trace } from "../lib/types"

test("a leftward native pair can keep the positive rail below its mate without swapping nets", () => {
  const input: SimpleRouteJson = {
    layerCount: 4,
    allowedLayers: ["inner1"],
    minTraceWidth: 0.1,
    minTraceToPadEdgeClearance: 0.1,
    minViaPadDiameter: 0.3,
    minViaHoleDiameter: 0.1,
    allowViaInPad: true,
    bounds: { minX: -5, maxX: 5, minY: -4, maxY: 4 },
    connections: ["P", "N"].map((name, i) => ({
      name,
      pointsToConnect: [
        { x: 3, y: i * 0.8 - 0.4, layer: "top" },
        { x: -3, y: i * 0.8 - 0.4, layer: "top" },
      ],
    })),
    buses: [
      {
        busId: "PAIR",
        connectionNames: ["P", "N"],
        allowedLayers: ["inner1"],
        minLength: 6,
        maxLength: 12,
        maxLengthSkew: 0.2,
      },
    ],
    differentialPairs: [
      {
        connectionNames: ["P", "N"],
        traceGap: 0.1,
        lengthTolerance: 0.05,
        maxUncoupledLength: 3,
      },
    ],
    obstacles: [-3, 3].flatMap((cx, i) =>
      [0, 0.8].flatMap((offset) =>
        [-0.4, 0.4].map((y, j) => ({
          type: "rect",
          shape: "circle" as const,
          componentId: `U${i}`,
          center: { x: cx + (i ? 1 : -1) * offset, y },
          width: 0.4,
          height: 0.4,
          layers: ["top"],
          connectedTo: offset === 0 ? [["P"], ["N"]][j] : [],
        })),
      ),
    ),
  }
  const before = structuredClone(input)
  const search = planNativePairedCarriers(input, {
    reversePairRails: true,
    busTargetLength: 10.5,
  })
  let result = search.next(),
    steps = 0
  try {
    while (!result.done && steps++ < 12_000) result = search.next()
    expect(result.done).toBe(true)
    expect(result.value).not.toBeNull()
    const traces = result.value as Trace[]
    expect(traces).toHaveLength(2)
    const p = traces.find((t) => t.connection_name === "P")!,
      n = traces.find((t) => t.connection_name === "N")!
    expect(p.route[p.coupledSection![0]].y).toBeLessThan(
      n.route[n.coupledSection![0]].y,
    )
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
    expect(pairLengthReports(input, traces)[0].matched).toBe(true)
    expect(pairCouplingReports(input, traces)[0].matched).toBe(true)
    expect(input).toEqual(before)
  } finally {
    if (!result.done) search.return(null)
  }
}, 30_000)
