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
import { expectCompletedRouting } from "../fixtures/expect-completed-routing"

// tscircuit/dataset-srj13@9f15a6d, example 01. Select the 17 J1 to U1
// connections as one bus and retain all 452 obstacles.
test("J1 to U1 clears the opposing pad rows before widening to via pitch", async (): Promise<void> => {
  const file = new URL(
    "../fixtures/srj13-01-j1-u1/input.srj.json.gz",
    import.meta.url,
  )
  const input: SimpleRouteJson = JSON.parse(
    gunzipSync(readFileSync(file)).toString(),
  )
  const solver = new BusLanesPipelineSolver(input)
  solver.solve()
  expectCompletedRouting(solver, input)
  expect(solver.traces).toHaveLength(17)
  for (const trace of solver.traces) {
    expect(trace.route.filter((p) => p.route_type === "via")).toHaveLength(2)
  }
  const graphics = new BusLanesSolver(solver.getOutput()).visualize()
  // Limit the view to J1 and U1 after validating the full board geometry.
  graphics.rects = graphics.rects?.filter(
    ({ center: { x, y } }) => x >= -46 && x <= -5 && y >= -26 && y <= 18,
  )
  graphics.points = []
  graphics.title = "SRJ13 example 01 · J1 to U1 · 17 signals"
  const svg = getSvgFromGraphicsObject(graphics, {
    backgroundColor: "white",
    includeTextLabels: false,
    svgWidth: 960,
    svgHeight: 1040,
  })
  await expect(svg).toMatchSvgSnapshot(import.meta.path)
})
