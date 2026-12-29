import { expect, test } from "bun:test"
import { pointSegmentDistanceToPoints } from "../lib/geometry"
import { routeSites, siteSearch } from "../lib/route-site-row"
import type { SimpleRouteJson, Terminal } from "../lib/types"

test("two escapes from a shared pad clear each other's drills", () => {
  const pad: Terminal = { x: 1, y: 2, layer: "top", pcb_port_id: "pin" }
  const input: SimpleRouteJson = {
    layerCount: 2,
    minTraceWidth: 0.1,
    minViaPadDiameter: 0.3,
    minViaHoleDiameter: 0.15,
    defaultObstacleMargin: 0.1,
    bounds: { minX: 0, maxX: 8, minY: 0, maxY: 4 },
    buses: [{ busId: "tap", connectionNames: ["A", "B"] }],
    connections: [
      { name: "A", pointsToConnect: [pad, { x: 7, y: 1, layer: "top" }] },
      { name: "B", pointsToConnect: [pad, { x: 7, y: 3, layer: "top" }] },
    ],
    obstacles: [],
  }
  const state = siteSearch({ input, pads: [pad], margin: 8 })!
  const near = { x: 3, y: 2 }
  const far = { x: 6, y: 2 }
  const search = routeSites({
    state,
    sites: [near, far],
    padIndices: [0, 0],
    fromPads: false,
    trial: { passes: 5, conflicts: Infinity },
    expansions: 10000,
  })
  let step = search.next()
  while (!step.done) step = search.next()
  const [short, long] = step.value!
  expect(short.at(-1)).toMatchObject(near)
  expect(long.at(-1)).toMatchObject(far)
  // Via radius + half the trace width + edge clearance.
  for (let i = 1; i < long.length; i++) {
    expect(
      pointSegmentDistanceToPoints(near, long[i - 1], long[i]),
    ).toBeGreaterThanOrEqual(0.3 - 1e-6)
  }
})
