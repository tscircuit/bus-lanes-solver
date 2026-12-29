import "bun-match-svg"
import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import { getSvgFromGraphicsObject } from "graphics-debug"
import {
  BusLanesPipelineSolver,
  BusLanesSolver,
  type SimpleRouteJson,
} from "../../lib"
import buses from "../fixtures/srj13-16/buses.json"
import { expectCompletedRouting } from "../fixtures/expect-completed-routing"

// dataset-srj13@9f15a6d has no bus declarations. Keep all 645 obstacles
// and request the 13 selected buses together so they share routing space.
test("SRJ13 example 16 routes all 13 banks together", async (): Promise<void> => {
  const file = new URL(
    "../fixtures/srj13-16/example-16.json.gz",
    import.meta.url,
  )
  const board: SimpleRouteJson = JSON.parse(
    gunzipSync(readFileSync(file)).toString(),
  )
  const names = new Set(buses.flatMap((bus) => bus.connectionNames))
  const input = {
    ...board,
    buses,
    connections: board.connections.filter((c) => names.has(c.name)),
  }
  const solver = new BusLanesPipelineSolver(input)
  solver.solve()
  expectCompletedRouting(solver, input)
  expect(input.buses).toHaveLength(13)
  expect(solver.traces).toHaveLength(116)
  for (const trace of solver.traces) {
    expect(trace.route.filter((p) => p.route_type === "via")).toHaveLength(2)
  }
  const graphics = new BusLanesSolver(solver.getOutput()).visualize()
  graphics.points = []
  graphics.title = "SRJ13 example 16 · 13 buses · 116 signals"
  await expect(
    getSvgFromGraphicsObject(graphics, {
      backgroundColor: "white",
      includeTextLabels: false,
      svgWidth: 2000,
      svgHeight: 1660,
    }),
  ).toMatchSvgSnapshot(import.meta.path)
}, 120_000)
