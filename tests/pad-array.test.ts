import { expect, test } from "bun:test"
import { findPadArray, padKey } from "../lib/dense-field/pad-array"
import type { Obstacle, SimpleRouteJson } from "../lib/types"

test("a partially populated package keeps its physical pitch when the trace width changes", () => {
  const obstacles: Obstacle[] = []
  const missing = { x: 3.5, y: 2.5 }
  for (let x = 0.5; x < 7; x++) {
    for (let y = 0.5; y < 5; y++) {
      if (x === missing.x && y === missing.y) continue
      obstacles.push({
        center: { x, y },
        width: 0.4,
        height: 0.4,
        layers: ["top"],
        connectedTo: [],
      })
    }
  }
  const input: SimpleRouteJson = {
    layerCount: 2,
    minTraceWidth: 0.09,
    bounds: { minX: 0, minY: 0, maxX: 20, maxY: 10 },
    obstacles,
    connections: [
      {
        name: "D0",
        pointsToConnect: [
          { x: 0.5, y: 1.5, layer: "top" },
          { x: 15, y: 3, layer: "top" },
        ],
      },
    ],
  }
  const array = findPadArray(input)
  expect(array).toMatchObject({ width: 7, height: 5, pitch: 1 })
  expect(array?.pads.has(padKey(missing))).toBe(false)
  expect(findPadArray({ ...input, minTraceWidth: 0.105 })).toEqual(array)
})
