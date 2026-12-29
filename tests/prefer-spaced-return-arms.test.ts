import { expect, test } from "bun:test"
import { signalTrace } from "../lib/flexible-signal-state"
import { length } from "../lib/geometry"
import { tuneSmoothLengths } from "../lib/smooth-length-tuning"
import type { SimpleRouteJson } from "../lib/types"

test("a packed bus uses wider returns when there is room on the carrier", () => {
  const points = [0, 8].map((x) => ({ x, y: 0, layer: "top" }))
  const connection = { name: "D", pointsToConnect: points }
  const input: SimpleRouteJson = {
    bounds: { minX: -1, maxX: 9, minY: -2, maxY: 2 },
    layerCount: 2,
    minTraceWidth: 0.1,
    minTraceToPadEdgeClearance: 0.1,
    obstacles: [],
    connections: [connection],
    buses: [{ busId: "data", connectionNames: ["D"], minLength: 13 }],
  }
  const trace = signalTrace(input, connection, points, "top")
  const [matched] = tuneSmoothLengths(input, [trace], new Map([["D", 13]]), {
    packMeanders: true,
  })
  expect(length(matched.route)).toBeCloseTo(13, 7)

  // Measure the separation of opposing straight sections on the actual copper.
  const returns = matched.route.filter(
    (p, i, route) =>
      i > 0 &&
      Math.abs(p.x - route[i - 1].x) < 1e-8 &&
      Math.abs(p.y - route[i - 1].y) > input.minTraceWidth,
  )
  expect(returns.length).toBeGreaterThanOrEqual(2)
  for (const [i, point] of returns.slice(1).entries()) {
    const gap = point.x - returns[i].x - input.minTraceWidth
    expect(gap).toBeGreaterThanOrEqual(3 * input.minTraceWidth - 1e-8)
  }
})
