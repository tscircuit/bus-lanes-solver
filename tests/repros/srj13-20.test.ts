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
import buses from "../fixtures/srj13-20/buses.json"
import { expectCompletedRouting } from "../fixtures/expect-completed-routing"

// tscircuit/dataset-srj13@9f15a6d, example-20. The source has no bus
// declarations. Group the 121 selected signals by component pair, keeping
// all 594 obstacles, the original terminals and board design rules.
test("SRJ13 example 20 routes all 14 banks together", async (): Promise<void> => {
  const file = new URL(
    "../fixtures/srj13-20/example-20.json.gz",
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
  expect(input.buses).toHaveLength(14)
  expect(solver.traces).toHaveLength(121)
  for (const trace of solver.traces) {
    expect(trace.route.filter((p) => p.route_type === "via")).toHaveLength(2)
  }
  const graphics = new BusLanesSolver(solver.getOutput()).visualize()
  graphics.points = []
  graphics.title = "SRJ13 example 20 · 14 buses · 121 signals"
  await expect(
    getSvgFromGraphicsObject(graphics, {
      backgroundColor: "white",
      includeTextLabels: false,
      svgWidth: 2000,
      svgHeight: 1660,
    }),
  ).toMatchSvgSnapshot(import.meta.path)
}, 120_000)
