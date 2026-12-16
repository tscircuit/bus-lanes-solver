import { getFanoutValidationSrj } from "../lib/get-fanout-validation-srj"
import { expect, test } from "bun:test"
import { validateRoutedCopperDrc } from "@tscircuit/fanout-solver"
import { routeAlternateSignalDogbones } from "../lib/alternate-signal-dogbones"
import { traceStaysInsideOutline } from "../lib/board-outline"
import type { SimpleRouteJson, Trace } from "../lib/types"

test("every dogbone quadrant rotates a concave outline with its copper", () => {
  const input: SimpleRouteJson = {
    layerCount: 4,
    minTraceWidth: 0.1,
    minTraceToPadEdgeClearance: 0.1,
    minViaPadDiameter: 0.3,
    minViaHoleDiameter: 0.1,
    minBoardEdgeClearance: 0.15,
    bounds: { minX: -4, maxX: 4, minY: -3, maxY: 3 },
    outline: [
      { x: -4, y: -3 },
      { x: 4, y: -3 },
      { x: 4, y: 3 },
      { x: -4, y: 3 },
      { x: -4, y: 1 },
      { x: 0, y: 1 },
      { x: 0, y: -1 },
      { x: -4, y: -1 },
    ],
    connections: [
      {
        name: "SIGNAL",
        pointsToConnect: [
          { x: -1.6, y: 1.6, layer: "top" },
          { x: 2.4, y: 1.6, layer: "top" },
        ],
      },
    ],
    obstacles: [
      [-2.4, -1.6],
      [2.4, 3.2],
    ].flatMap((xs, i) =>
      xs.flatMap((x) =>
        [1.6, 2.4].map((y) => ({
          type: "rect",
          shape: "circle" as const,
          componentId: `U${i}`,
          center: { x, y },
          width: 0.4,
          height: 0.4,
          layers: ["top"],
          connectedTo: y === 1.6 && x === (i ? 2.4 : -1.6) ? ["SIGNAL"] : [],
        })),
      ),
    ),
  }
  const before = structuredClone(input)
  for (let attempt = 0; attempt < 4; attempt++) {
    const routed = routeAlternateSignalDogbones(
      input,
      {
        targetLayers: new Map([["SIGNAL", "inner1"]]),
        viaDiameter: 0.3,
        viaHoleDiameter: 0.1,
        traceWidth: 0.1,
        clearance: 0.1,
        boardEdgeClearance: 0.15,
      },
      attempt,
    )
    expect(routed.traces).toHaveLength(2)
    for (const trace of routed.traces)
      expect(traceStaysInsideOutline(input, trace as Trace)).toBe(true)
    expect(
      validateRoutedCopperDrc({
        inputSrj: getFanoutValidationSrj(input),
        routedSrj: getFanoutValidationSrj({ ...input, traces: routed.traces }),
        clearance: 0.1,
        allowBlindAndBuriedVias: false,
      }).valid,
    ).toBe(true)
  }
  expect(input).toEqual(before)
})
