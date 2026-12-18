import { getFanoutValidationSrj } from "../lib/get-fanout-validation-srj"
import { expect, test } from "bun:test"
import {
  getCopperLayerNames,
  validateRoutedCopperDrc,
} from "@tscircuit/fanout-solver"
import { initialSignalDogbones } from "../lib/initial-signal-dogbones"
import type { SimpleRouteJson } from "../lib/types"

test("mixed escapes retain normal fanouts and existing plated carrier access", () => {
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
  const options = {
    targetLayers: new Map([
      ["NORMAL", "inner5"],
      ["PAD", "inner5"],
    ]),
    viaDiameter: 0.3,
    viaHoleDiameter: 0.1,
    traceWidth: 0.1,
    clearance: 0.1,
  }
  const result = initialSignalDogbones(input, options, 0)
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

  for (const normalPadWidth of [0.25, 0.4]) {
    const mixed = structuredClone(input)
    const plated = mixed.connections[0].pointsToConnect[0]
    plated.pcb_port_id = "plated_terminal"
    plated.layers = getCopperLayerNames(mixed.layerCount)
    for (const obstacle of mixed.obstacles) {
      if (obstacle.connectedTo.includes("NORMAL")) {
        obstacle.width = normalPadWidth
        obstacle.height = normalPadWidth
        if (obstacle.center.x === plated.x) obstacle.layers = plated.layers
      }
      if (obstacle.connectedTo.includes("PAD") && obstacle.center.x === 3) {
        obstacle.width = 0.25
        obstacle.height = 0.25
      }
    }
    const originalMixed = structuredClone(mixed)
    const mixedResult = initialSignalDogbones(mixed, options, 0)
    expect(mixedResult.connections[0].pointsToConnect[0]).toEqual({
      ...plated,
      layer: "inner5",
    })
    expect(mixedResult.traces).toHaveLength(3)
    expect(
      mixedResult.traces.some((trace) =>
        trace.route.some(
          (point) =>
            point.route_type === "via" &&
            point.x === plated.x &&
            point.y === plated.y,
        ),
      ),
    ).toBe(false)
    expect(
      validateRoutedCopperDrc({
        inputSrj: getFanoutValidationSrj(mixed),
        routedSrj: getFanoutValidationSrj({
          ...mixed,
          traces: mixedResult.traces,
        }),
        clearance: 0.1,
      }).valid,
    ).toBe(true)
    expect(mixed).toEqual(originalMixed)
  }
})
