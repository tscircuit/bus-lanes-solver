import { expect, test } from "bun:test"
import { preferPairCorridors } from "../lib/prefer-pair-corridors"
import type { SimpleRouteJson } from "../lib/types"

test("a skew-only pair has the same routing goal in either pin order", () => {
  const input: SimpleRouteJson = {
    layerCount: 4,
    minTraceWidth: 0.1,
    minTraceToPadEdgeClearance: 0.12,
    bounds: { minX: -5, minY: -5, maxX: 20, maxY: 20 },
    obstacles: [],
    connections: ["P", "N", "A"].map((name, y) => ({
      name,
      pointsToConnect: [0, 10].map((x) => ({ x, y, layer: "top" })),
    })),
    differentialPairs: [{ connectionNames: ["P", "N"], lengthTolerance: 0.2 }],
  }
  input.connections[2].pointsToConnect.push({ x: 15, y: 5, layer: "top" })
  const preferred = preferPairCorridors(input)
  expect(preferred?.differentialPairs?.[0]).toMatchObject({
    traceGap: 0.12,
    maxUncoupledLength: 5.5,
  })
  input.connections[1].pointsToConnect.reverse()
  for (const { pointsToConnect } of input.connections)
    for (const point of pointsToConnect)
      [point.x, point.y] = [6 - point.y, point.x + 1]
  expect(preferPairCorridors(input)?.differentialPairs).toEqual(
    preferred?.differentialPairs,
  )
  expect(input.differentialPairs).toEqual([
    { connectionNames: ["P", "N"], lengthTolerance: 0.2 },
  ])
  expect(preferPairCorridors(preferred!)).toBeNull()
})
