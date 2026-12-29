import { expect, test } from "bun:test"
import { signalTrace } from "../lib/flexible-signal-state"
import { length } from "../lib/geometry"
import { tuneSmoothLengths } from "../lib/smooth-length-tuning"
import type { SimpleRouteJson } from "../lib/types"
import { fixedCopper, routeCopper, VectorScene } from "../lib/vector-scene"

test("a crowded lane can reclaim space from a neighbor's wider returns", () => {
  const connections = [0, 1, 2].map((y) => ({
    name: `D${y}`,
    pointsToConnect: [0, 5].map((x) => ({ x, y, layer: "top" })),
  }))
  const input: SimpleRouteJson = {
    layerCount: 2,
    minTraceWidth: 0.1,
    minTraceToPadEdgeClearance: 0.1,
    bounds: { minX: -0.4, maxX: 5.4, minY: -0.25, maxY: 2.25 },
    obstacles: [],
    connections,
  }
  const traces = connections.map((c) =>
    signalTrace(input, c, c.pointsToConnect, "top"),
  )
  const targets = new Map(connections.map((c) => [c.name, 6.2]))
  const matched = tuneSmoothLengths(input, traces, targets, {
    packMeanders: true,
    maxCandidates: 256,
  })
  const copper = [...fixedCopper(input), ...matched.flatMap(routeCopper)]
  expect(matched).toHaveLength(3)
  for (const [i, trace] of matched.entries()) {
    expect(length(trace.route)).toBeCloseTo(6.2, 7)
    const scene = new VectorScene(
      input,
      connections[i],
      input.minTraceWidth,
      copper,
    )
    expect(scene.pathVisible(trace.route)).toBe(true)
  }
})
