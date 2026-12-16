import { getFanoutValidationSrj } from "../lib/get-fanout-validation-srj"
import "bun-match-svg"
import { expect, test } from "bun:test"
import { getSvgFromGraphicsObject } from "graphics-debug"
import {
  validateOriginalEndpointConnectivity,
  validateRoutedCopperDrc,
} from "@tscircuit/fanout-solver"
import { planNativePairedCarriers } from "../lib/plan-native-paired-carriers"
import { pairLengthReports } from "../lib/route-lengths"
import { pairCouplingReports } from "../lib/pair-coupling"
import { exteriorPairSpacingReports } from "../lib/exterior-pair-spacing"
import type { SimpleRouteJson, Trace } from "../lib/types"

test("native paired carriers can stay on their SMT pad layer without vias", async () => {
  const input: SimpleRouteJson = {
    layerCount: 4,
    allowedLayers: ["top"],
    allowViaInPad: true,
    minTraceWidth: 0.1,
    minTraceToPadEdgeClearance: 0.1,
    minViaPadDiameter: 0.3,
    minViaHoleDiameter: 0.1,
    bounds: { minX: -3, maxX: 3, minY: -5, maxY: 5 },
    connections: ["P", "N"].map((name, i) => ({
      name,
      pointsToConnect: [
        { x: i * 0.6 - 0.3, y: 3, layer: "top" },
        { x: i * 0.6 - 0.3, y: -3, layer: "top" },
      ],
    })),
    buses: [
      {
        busId: "USB",
        connectionNames: ["P", "N"],
        allowedLayers: ["top"],
        traceWidth: 0.1,
        minLength: 6,
        maxLength: 9,
        maxLengthSkew: 0.1,
      },
    ],
    differentialPairs: [
      {
        connectionNames: ["P", "N"],
        traceGap: 0.1,
        lengthTolerance: 0.1,
        maxUncoupledLength: 2,
      },
    ],
    obstacles: [-1, 1].flatMap((sign) =>
      [0, 0.8].flatMap((offset) =>
        [-0.3, 0.3].map((x, i) => ({
          type: "rect",
          shape: "circle" as const,
          componentId: sign > 0 ? "U1" : "J1",
          center: { x, y: sign * (3 + offset) },
          width: 0.3,
          height: 0.3,
          layers: ["top"],
          connectedTo: offset === 0 ? [["P"], ["N"]][i] : [],
        })),
      ),
    ),
  }
  const before = structuredClone(input),
    search = planNativePairedCarriers(input, {
      busTargetLength: 0,
      balanceApproaches: true,
      maxApproachPasses: 8,
      maxExpansionsPerRoute: 100000,
    })
  let result = search.next(),
    steps = 0
  try {
    while (!result.done && steps++ < 20000) result = search.next()
    expect(result.done).toBe(true)
    expect(result.value).not.toBeNull()
    const traces = result.value as Trace[]
    expect(traces).toHaveLength(2)
    expect(
      traces.flatMap((trace) =>
        trace.route.filter((p) => p.route_type === "via"),
      ),
    ).toHaveLength(0)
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
    expect(exteriorPairSpacingReports(input, traces)[0].matched).toBe(true)
    expect(input).toEqual(before)
    await expect(
      getSvgFromGraphicsObject({
        title:
          "2/2 planar native pair; zero vias; connectivity, DRC, skew and coupling passed",
        circles: input.obstacles.map((pad) => ({
          center: pad.center,
          radius: 0.15,
          fill: "#aaa",
        })),
        lines: traces.map((trace) => ({
          points: trace.route,
          strokeColor: trace.connection_name === "P" ? "#e80" : "#36c",
          strokeWidth: 0.1,
        })),
      }),
    ).toMatchSvgSnapshot(import.meta.path)
  } finally {
    if (!result.done) search.return(null)
  }
}, 30000)
