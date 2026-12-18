import "bun-match-svg"
import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import { getSvgFromGraphicsObject } from "graphics-debug"
import { BusLanesSolver } from "../../lib"
import { routeCoupledPairTopology } from "../../lib/coupled-pair-routing"
import type { SimpleRouteJson } from "../../lib/types"
import { fixedCopper, type Copper } from "../../lib/vector-scene"
import { CopperConflictIndex } from "../../lib/copper-conflict-index"
import { pairLengthReports } from "../../lib/route-lengths"
import { pairCouplingReports } from "../../lib/pair-coupling"

test("H616 coupled pair search steps across escape orders", async (): Promise<void> => {
  const { input, pair, fixed, negotiation } = JSON.parse(
    gunzipSync(
      readFileSync(
        new URL("../fixtures/h616-pair-escape-orders.json.gz", import.meta.url),
      ),
    ).toString(),
  ) as {
    input: SimpleRouteJson
    pair: NonNullable<SimpleRouteJson["differentialPairs"]>[number]
    fixed: Copper[]
    negotiation: { copper: Copper[]; penalty: number; variant: number }
  }
  // Each yield is one step of a centerline or escape search.
  const search = routeCoupledPairTopology({ input, pair, fixed, negotiation })
  let searchSteps = 0
  let step = search.next()
  while (!step.done) {
    searchSteps++
    step = search.next()
  }
  const traces = step.value
  expect(traces?.length).toBe(2)
  if (!traces) throw Error("H616 pair did not route")

  const pairInput = { ...input, differentialPairs: [pair] }
  expect(pairLengthReports(pairInput, traces)[0].matched).toBe(true)
  expect(pairCouplingReports(pairInput, traces)[0].matched).toBe(true)
  expect(
    new CopperConflictIndex().firstConflict(
      fixedCopper({ ...input, obstacles: [], traces }),
      fixed,
      input.minTraceToPadEdgeClearance! - 1e-8,
    ),
  ).toBeUndefined()

  const points = traces.flatMap((trace) => trace.route)
  const window = {
    minX: Math.min(...points.map((point) => point.x)) - 1.5,
    maxX: Math.max(...points.map((point) => point.x)) + 1.5,
    minY: Math.min(...points.map((point) => point.y)) - 1.5,
    maxY: Math.max(...points.map((point) => point.y)) + 1.5,
  }
  const graphics = new BusLanesSolver({
    ...input,
    bounds: window,
    connections: [],
    obstacles: input.obstacles.filter((obstacle) =>
      isInside({ point: obstacle.center, window }),
    ),
    traces: [
      ...(input.traces ?? []).filter((trace) =>
        trace.route.some((point) => isInside({ point, window })),
      ),
      ...traces,
    ],
  }).visualize()
  graphics.title = `H616 pair ${pair.connectionNames.join(" / ")}: ${searchSteps} search steps`
  graphics.texts = [
    {
      x: window.minX,
      y: window.maxY + 0.3,
      text: graphics.title,
      color: "#111827",
      fontSize: 0.35,
      anchorSide: "bottom_left",
    },
  ]
  await expect(
    getSvgFromGraphicsObject(graphics, { backgroundColor: "white" }),
  ).toMatchSvgSnapshot(import.meta.path)
})

function isInside({
  point,
  window,
}: {
  point: { x: number; y: number }
  window: { minX: number; maxX: number; minY: number; maxY: number }
}): boolean {
  return (
    point.x >= window.minX &&
    point.x <= window.maxX &&
    point.y >= window.minY &&
    point.y <= window.maxY
  )
}
