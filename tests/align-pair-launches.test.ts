import { expect, test } from "bun:test"
import { alignPairLaunches } from "../lib/align-pair-launches"
import { initialSignalDogbones } from "../lib/initial-signal-dogbones"
import {
  ownedSignalEscapes,
  signalDogboneOptions,
} from "../lib/repair-bus-dogbones"
import type { SimpleRouteJson } from "../lib/types"

function sameOrder(input: SimpleRouteJson): boolean {
  const [[a, b], [c, d]] = input.connections.map((c) => c.pointsToConnect)
  const x = b.x - a.x,
    y = b.y - a.y
  const start = x * (c.y - a.y) - y * (c.x - a.x)
  const end = x * (d.y - b.y) - y * (d.x - b.x)
  return start * end > 0
}

test("a horizontal pair of pads can reach a vertical pair without swapping rail order", () => {
  const native: SimpleRouteJson = {
    bounds: { minX: -6, minY: -6, maxX: 6, maxY: 6 },
    layerCount: 4,
    minTraceWidth: 0.1,
    minViaPadDiameter: 0.35,
    minViaHoleDiameter: 0.15,
    minTraceToPadEdgeClearance: 0.1,
    differentialPairs: [{ connectionNames: ["P", "N"], lengthTolerance: 0.1 }],
    connections: [
      {
        name: "P",
        pointsToConnect: [
          { x: -3, y: -2, layer: "top" },
          { x: 3, y: 2, layer: "top" },
        ],
      },
      {
        name: "N",
        pointsToConnect: [
          { x: -2.2, y: -2, layer: "top" },
          { x: 3, y: 2.8, layer: "top" },
        ],
      },
    ],
    obstacles: [],
  }
  for (const sign of [-1, 1]) {
    for (let x = -1; x <= 1; x++)
      for (let y = -1; y <= 1; y++) {
        const center = { x: 3 * sign + x * 0.8, y: 2 * sign + y * 0.8 }
        const owners = native.connections.filter((c) =>
          c.pointsToConnect.some((p) => p.x === center.x && p.y === center.y),
        )
        native.obstacles.push({
          center,
          componentId: String(sign),
          layers: ["top"],
          width: 0.38,
          height: 0.38,
          connectedTo: owners.map((c) => c.name),
        })
      }
  }
  const targets = new Map(native.connections.map((c) => [c.name, "inner1"]))
  const initial = initialSignalDogbones(
    native,
    signalDogboneOptions(native, targets),
    0,
  )
  const allocation = {
    ...native,
    connections: initial.connections as SimpleRouteJson["connections"],
  }
  const escapes = ownedSignalEscapes(native, initial.traces)
  const result = alignPairLaunches({
    native,
    allocation,
    escapes,
    targets,
    split: new Set(),
  })
  expect(sameOrder(allocation)).toBe(false)
  expect(sameOrder(result.allocation)).toBe(true)
  expect(result.escapes).toHaveLength(4)
})
