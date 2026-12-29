import { expect, test } from "bun:test"
import { toP, uv } from "../lib/dense-field/cuts"
import { findPadArray } from "../lib/dense-field/pad-array"
import type { Obstacle } from "../lib/types"

test("the last exit of a rotated 64-column package stays on its own row", () => {
  const obstacles: Obstacle[] = []
  const pitch = 0.8
  const angle = Math.PI / 2
  for (let column = 0; column < 64; column++) {
    for (let row = 0; row < 8; row++) {
      const x = row * pitch
      const y = column * pitch
      const center = {
        x: x * Math.cos(angle) - y * Math.sin(angle),
        y: x * Math.sin(angle) + y * Math.cos(angle),
      }
      obstacles.push({
        center,
        width: 0.4,
        height: 0.4,
        layers: ["top"],
        connectedTo: [],
      })
    }
  }

  const array = findPadArray({
    obstacles,
    layerCount: 2,
    minTraceWidth: 0.1,
    bounds: { minX: -55, maxX: 12, minY: -8, maxY: 8 },
    connections: [
      {
        name: "D0",
        pointsToConnect: [
          { x: 0, y: 0, layer: "top" },
          { x: 10, y: 0, layer: "top" },
        ],
      },
    ],
  })
  expect(array).toMatchObject({ width: 64, height: 8, pitch })
  expect(array?.pads.size).toBe(512)
  const exit = toP(2 * array!.width, 2)
  expect(uv(exit)).toEqual([128, 2])
})
