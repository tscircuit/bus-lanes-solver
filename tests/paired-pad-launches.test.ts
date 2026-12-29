import { expect, test } from "bun:test"
import { pairedPadLaunches } from "../lib/paired-pad-launches"
import type { SimpleRouteJson } from "../lib/types"

test("reserve only mandatory barrels for mixed surface differential pairs", () => {
  const connections = ["P", "N"].map((name, i) => ({
    name,
    pointsToConnect: [
      { x: 1, y: 1 + i, layer: "top" },
      { x: 7, y: 1 + i, layer: "bottom" },
    ],
  }))
  const input: SimpleRouteJson = {
    connections,
    layerCount: 4,
    allowedLayers: ["bottom", "inner1"],
    differentialPairs: [{ connectionNames: ["P", "N"], lengthTolerance: 0.12 }],
    bounds: { minX: 0, maxX: 8, minY: 0, maxY: 5 },
    minTraceWidth: 0.1,
    minViaPadDiameter: 0.3,
    allowViaInPad: true,
    obstacles: connections.flatMap(({ name, pointsToConnect }) =>
      pointsToConnect.map(({ x, y, layer }) => ({
        componentId: layer,
        center: { x, y },
        layers: [layer],
        width: 0.4,
        height: 0.4,
        connectedTo: [name],
      })),
    ),
  }
  const plan = pairedPadLaunches(input)
  expect(plan?.[0]?.layers).toEqual(["inner1", "bottom"])
  expect(plan?.[0]?.required.map((t) => t.connection_name)).toEqual(["P", "N"])
  expect(pairedPadLaunches({ ...input, allowViaInPad: false })).toBeUndefined()
  input.obstacles.push({
    center: { x: 1, y: 1 },
    layers: ["inner2"],
    width: 0.4,
    height: 0.4,
    connectedTo: ["other"],
  })
  expect(pairedPadLaunches(input)).toBeUndefined()
})
