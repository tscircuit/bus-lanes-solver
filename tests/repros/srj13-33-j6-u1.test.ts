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

// tscircuit/dataset-srj13@9f15a6d, example 33. Select the five J6 to U1
// connections as one bus and retain all 572 obstacles.
test("J6 to U1 leaves room for every bend before the via row", async (): Promise<void> => {
  const file = new URL(
    "../fixtures/srj13-33-j6-u1/input.srj.json.gz",
    import.meta.url,
  )
  const input: SimpleRouteJson = JSON.parse(
    gunzipSync(readFileSync(file)).toString(),
  )
  const solver = new BusLanesPipelineSolver(input)
  solver.solve()
  expectCompletedRouting(solver, input)
  expect(solver.traces).toHaveLength(5)
  for (const trace of solver.traces) {
    expect(trace.route.filter((p) => p.route_type === "via")).toHaveLength(2)
  }
  const graphics = new BusLanesSolver(solver.getOutput()).visualize()
  // Limit the view to J6 and U1 after validating the full board geometry.
  graphics.rects = graphics.rects?.filter(
    ({ center: { x, y } }) => x >= -27 && x <= 63 && y >= -9 && y <= 15,
  )
  for (const circle of graphics.circles ?? []) {
    if (circle.fill === "transparent") circle.fill = "#db2777"
  }
  graphics.points = []
  graphics.title = "SRJ13 example 33 · J6 to U1 · 5 signals"
  const svg = getSvgFromGraphicsObject(graphics, {
    backgroundColor: "white",
    includeTextLabels: false,
    svgWidth: 960,
    svgHeight: 320,
  })
  await expect(svg).toMatchSvgSnapshot(import.meta.path)
})
