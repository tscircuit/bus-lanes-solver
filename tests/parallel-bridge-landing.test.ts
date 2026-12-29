import { expect, test } from "bun:test"
import { bridgeLanding } from "../lib/dense-field/bridge-landing"
import { siteSearch } from "../lib/route-site-row"
import type { SimpleRouteJson } from "../lib/types"

test("a bridge turns the row together and leaves the search grid reusable", () => {
  const pads = Array.from({ length: 6 }, (_, i) => ({
    x: (i - 1) / 5,
    y: 0,
    layer: "top",
  }))
  const sites = pads.map((_, i) => ({ x: 0, y: 5 + i * 0.4 }))
  const input: SimpleRouteJson = {
    layerCount: 2,
    bounds: { minX: -3, minY: -2, maxX: 3, maxY: 10 },
    minTraceWidth: 0.1,
    minViaPadDiameter: 0.3,
    defaultObstacleMargin: 0.1,
    obstacles: [],
    connections: pads.map((pad, i) => ({
      name: `D${i}`,
      pointsToConnect: [pad, { ...sites[i], layer: "top" }],
    })),
    buses: [{ busId: "data", connectionNames: pads.map((_, i) => `D${i}`) }],
  }
  const state = siteSearch({ input, pads, margin: 10 })!
  const fixed = state.fixed.slice()
  const search = bridgeLanding({ state, sites })
  let result = search.next()
  while (!result.done) result = search.next()
  expect(result.value).toHaveLength(pads.length)
  for (const [i, path] of result.value!.entries()) {
    expect(path[0]).toMatchObject(pads[i])
    expect(path.at(-1)!.x).toBeCloseTo(-1)
    expect(path.at(-1)!.y).toBeCloseTo(sites[i].y + 1)
    expect(path.at(-3)!.x).toBeCloseTo(pads[i].x)
  }
  expect(state.fixed).toEqual(fixed)
})
