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

// tscircuit/dataset-srj13@9f15a6d, example 46. Select the J1 to U1
// signals as one bus and retain all 344 obstacles.
test("SRJ13 example 46 fits the inner turns between the header and BGA", async (): Promise<void> => {
  const file = new URL(
    "../fixtures/srj13-46-j1-u1/input.srj.json.gz",
    import.meta.url,
  )
  const input: SimpleRouteJson = JSON.parse(
    gunzipSync(readFileSync(file)).toString(),
  )
  const solver = new BusLanesPipelineSolver(input)
  solver.solve()
  expectCompletedRouting(solver, input)
  expect(solver.traces).toHaveLength(6)
  for (const trace of solver.traces) {
    expect(trace.route.filter((p) => p.route_type === "via")).toHaveLength(2)
  }
  const graphics = new BusLanesSolver(solver.getOutput()).visualize()
  // Crop the view after checking the entire board.
  graphics.rects = graphics.rects?.filter(
    ({ center: { x, y } }) => x >= -3.2 && x <= 28.37 && y >= -8.4 && y <= 8.4,
  )
  for (const circle of graphics.circles ?? []) {
    if (circle.fill === "transparent") circle.fill = "#db2777"
  }
  graphics.points = []
  const svg = getSvgFromGraphicsObject(graphics, {
    backgroundColor: "white",
    includeTextLabels: false,
    svgWidth: 1200,
    svgHeight: 640,
  })
  await expect(svg).toMatchSvgSnapshot(import.meta.path)
})
