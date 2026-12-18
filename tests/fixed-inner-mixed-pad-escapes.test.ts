import { getFanoutValidationSrj } from "../lib/get-fanout-validation-srj"
import { expect, test } from "bun:test"
import { initialSignalDogbones } from "../lib/initial-signal-dogbones"
import { validateRoutedCopperDrc } from "@tscircuit/fanout-solver"
import type { SimpleRouteJson } from "../lib/types"

test("a fixed carrier can mix a contained pad via with a normal remote escape", () => {
  const input: SimpleRouteJson = {
    layerCount: 8,
    minTraceWidth: 0.1,
    minTraceToPadEdgeClearance: 0.1,
    minViaPadDiameter: 0.3,
    minViaHoleDiameter: 0.1,
    allowViaInPad: true,
    bounds: { minX: -6, maxX: 6, minY: -3, maxY: 3 },
    connections: [
      {
        name: "DATA",
        pointsToConnect: [
          { x: -3, y: 0, layer: "top" },
          { x: 3, y: 0, layer: "top" },
        ],
      },
    ],
    buses: [
      { busId: "DATA", connectionNames: ["DATA"], allowedLayers: ["inner5"] },
    ],
    obstacles: [
      ...[-3, 3].flatMap((cx, i) =>
        [-1, 0, 1].flatMap((x) =>
          [-1, 0, 1].map((y) => ({
            type: "rect",
            shape: "circle" as const,
            componentId: `U${i}`,
            center: { x: cx + x, y },
            width: 0.4,
            height: 0.4,
            layers: ["top"],
            connectedTo: x === 0 && y === 0 ? ["DATA"] : [],
          })),
        ),
      ),
      ...[-3].flatMap((cx) =>
        [
          { center: { x: cx - 0.9, y: 0 }, width: 1.2, height: 3 },
          { center: { x: cx + 0.9, y: 0 }, width: 1.2, height: 3 },
          { center: { x: cx, y: -0.9 }, width: 3, height: 1.2 },
          { center: { x: cx, y: 0.9 }, width: 3, height: 1.2 },
        ].map((o) => ({
          ...o,
          type: "rect",
          layers: ["bottom"],
          connectedTo: ["OTHER"],
        })),
      ),
      ...["inner1", "inner4", "inner6"].map((layer) => ({
        type: "rect",
        isCopperPour: true,
        center: { x: 0, y: 0 },
        width: 12,
        height: 6,
        layers: [layer],
        connectedTo: ["GND"],
      })),
    ],
  }
  const options = {
    targetLayers: new Map([["DATA", "inner5"]]),
    viaDiameter: 0.3,
    viaHoleDiameter: 0.1,
    traceWidth: 0.1,
    clearance: 0.1,
  }
  input.obstacles.push({
    type: "rect",
    center: { x: 3, y: 0 },
    width: 0.4,
    height: 0.4,
    layers: ["bottom"],
    connectedTo: ["OTHER"],
  })
  const original = structuredClone(input)
  const result = initialSignalDogbones(input, options, 0)
  const vias = result.traces.flatMap((t) =>
    t.route.filter((p) => p.route_type === "via"),
  )
  expect(vias).toHaveLength(2)
  expect(vias[0]).toMatchObject({ x: -3, y: 0 })
  expect(Math.hypot(vias[1].x - 3, vias[1].y)).toBeGreaterThan(0.3)
  expect(
    result.connections[0].pointsToConnect.every(
      (p) => "layer" in p && p.layer === "inner5",
    ),
  ).toBe(true)
  expect(
    validateRoutedCopperDrc({
      inputSrj: getFanoutValidationSrj(input),
      routedSrj: getFanoutValidationSrj({ ...input, traces: result.traces }),
      clearance: 0.1,
    }).issues,
  ).toEqual([])
  expect(input).toEqual(original)
  const blocked = structuredClone(input)
  blocked.obstacles.push({
    type: "rect",
    center: { x: -3, y: 0 },
    width: 0.4,
    height: 0.4,
    layers: ["bottom"],
    connectedTo: ["OTHER"],
  })
  expect(() => initialSignalDogbones(blocked, options, 0)).toThrow(
    "No collision-free local dogbone assignment",
  )
})
