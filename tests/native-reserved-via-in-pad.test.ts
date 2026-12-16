import { getFanoutValidationSrj } from "../lib/get-fanout-validation-srj"
import { expect, test } from "bun:test"
import { initialSignalDogbones } from "../lib/initial-signal-dogbones"
import { matchNativeCarrierSignals } from "../lib/match-native-carrier-signals"
import {
  validateOriginalEndpointConnectivity,
  validateRoutedCopperDrc,
} from "@tscircuit/fanout-solver"
import type { SimpleRouteJson, Trace } from "../lib/types"
test("reserved contained pad vias can retain zero planar TOP escape length", () => {
  const input: SimpleRouteJson = {
    layerCount: 4,
    allowedLayers: ["inner1"],
    allowViaInPad: true,
    minTraceWidth: 0.1,
    minTraceToPadEdgeClearance: 0.1,
    minViaPadDiameter: 0.3,
    minViaHoleDiameter: 0.1,
    bounds: { minX: -4.03, maxX: 4, minY: -3.03, maxY: 3 },
    connections: [
      {
        name: "SIGNAL",
        pointsToConnect: [
          { x: -2, y: 0, layer: "top" },
          { x: 2, y: 0, layer: "top" },
        ],
      },
    ],
    obstacles: [-2, 2].flatMap((x, i) =>
      [0, 0.8].flatMap((dy) =>
        [0, 0.8].map((dx) => ({
          type: "rect",
          shape: "circle" as const,
          componentId: `U${i}`,
          center: { x: x + dx, y: dy },
          width: 0.4,
          height: 0.4,
          layers: ["top"],
          connectedTo: !dx && !dy ? ["SIGNAL"] : [],
        })),
      ),
    ),
  }
  const r = 0.252,
    b = input.bounds
  for (const [x0, x1, y0, y1] of [
    [b.minX, b.maxX, b.minY, -r],
    [b.minX, b.maxX, r, b.maxY],
    [b.minX, -2 - r, -r, r],
    [-2 + r, 2 - r, -r, r],
    [2 + r, b.maxX, -r, r],
  ])
    input.obstacles.push({
      type: "rect",
      center: { x: (x0 + x1) / 2, y: (y0 + y1) / 2 },
      width: x1 - x0,
      height: y1 - y0,
      layers: ["bottom"],
      connectedTo: ["OTHER"],
    })
  const before = structuredClone(input),
    native = initialSignalDogbones(
      input,
      {
        targetLayers: new Map([["SIGNAL", "inner1"]]),
        viaDiameter: 0.3,
        viaHoleDiameter: 0.1,
        traceWidth: 0.1,
        clearance: 0.1,
      },
      0,
    )
  expect(native.traces).toHaveLength(2)
  for (const t of native.traces) {
    expect(t.route).toHaveLength(3)
    const a = t.route[0],
      b = t.route[1]
    if (!("x" in a) || !("x" in b)) throw Error("Expected local dogbone points")
    expect(a.x).toBe(b.x)
    expect(a.y).toBe(b.y)
  }
  const work = matchNativeCarrierSignals(input, [], {
    reservedEscapes: native.traces as Trace[],
    gridStep: 0.1,
    fineGridStep: 0.1,
    maxPasses: 2,
    maxLocalPasses: 2,
    maxExpansionsPerRoute: 100000,
  })
  let state = work.next(),
    steps = 0
  try {
    while (!state.done && steps++ < 10000) state = work.next()
    expect(state.done).toBe(true)
    expect(state.value).not.toBeNull()
    const traces = state.value as Trace[]
    expect(traces).toHaveLength(1)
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
    if (!state.done) work.return(null)
  }
})
