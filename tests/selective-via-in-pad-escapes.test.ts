import { getFanoutValidationSrj } from "../lib/get-fanout-validation-srj"
import { expect, test } from "bun:test"
import { validateRoutedCopperDrc } from "@tscircuit/fanout-solver"
import { initialSignalDogbones } from "../lib/initial-signal-dogbones"
import type { SimpleRouteJson } from "../lib/types"

test("normal fanouts stay available when only one connection needs pad vias", () => {
  const input: SimpleRouteJson = {
    layerCount: 8,
    minTraceWidth: 0.1,
    minTraceToPadEdgeClearance: 0.1,
    minViaPadDiameter: 0.3,
    minViaHoleDiameter: 0.1,
    allowViaInPad: true,
    bounds: { minX: -6, maxX: 6, minY: -3, maxY: 4 },
    connections: ["NORMAL", "PAD"].map((name, i) => ({
      name,
      pointsToConnect: [
        { x: -3, y: i * 2 - 0.4, layer: "top" },
        { x: 3, y: i * 2 - 0.4, layer: "top" },
      ],
    })),
    buses: [
      {
        busId: "DATA",
        connectionNames: ["NORMAL", "PAD"],
        allowedLayers: ["inner5"],
      },
    ],
    obstacles: [-3, 3].flatMap((cx, i) =>
      [-1, 0, 1].flatMap((dx) =>
        [-1.4, -0.4, 0.6, 1.6, 2.6].map((y) => ({
          type: "rect",
          shape: "circle" as const,
          componentId: `U${i}`,
          center: { x: cx + dx, y },
          width: 0.4,
          height: 0.4,
          layers: ["top"],
          connectedTo:
            dx === 0 && Math.abs(y + 0.4) < 1e-6
              ? ["NORMAL"]
              : dx === 0 && Math.abs(y - 1.6) < 1e-6
                ? ["PAD"]
                : [],
        })),
      ),
    ),
  }
  input.obstacles.push(
    ...[
      { center: { x: -3.9, y: 1.6 }, width: 1.2, height: 3 },
      { center: { x: -2.1, y: 1.6 }, width: 1.2, height: 3 },
      { center: { x: -3, y: 0.7 }, width: 3, height: 1.2 },
      { center: { x: -3, y: 2.5 }, width: 3, height: 1.2 },
    ].map((o) => ({
      ...o,
      type: "rect",
      layers: ["bottom"],
      connectedTo: ["OTHER"],
    })),
  )
  const before = structuredClone(input)
  const result = initialSignalDogbones(
    input,
    {
      targetLayers: new Map([
        ["NORMAL", "inner5"],
        ["PAD", "inner5"],
      ]),
      viaDiameter: 0.3,
      viaHoleDiameter: 0.1,
      traceWidth: 0.1,
      clearance: 0.1,
    },
    0,
  )
  const padVias = result.traces.filter((t) =>
    t.pcb_trace_id?.startsWith("via_in_pad_"),
  )
  expect(padVias).toHaveLength(2)
  expect(padVias.every((t) => t.connection_name === "PAD")).toBe(true)
  expect(
    result.traces.filter((t) => t.connection_name === "NORMAL"),
  ).toHaveLength(2)
  expect(
    validateRoutedCopperDrc({
      inputSrj: getFanoutValidationSrj(input),
      routedSrj: getFanoutValidationSrj({ ...input, traces: result.traces }),
      clearance: 0.1,
    }).valid,
  ).toBe(true)
  expect(input).toEqual(before)
})
